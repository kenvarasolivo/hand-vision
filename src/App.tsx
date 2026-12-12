import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Crosshair,
  Flame,
  Frame,
  Orbit,
  RefreshCw,
} from 'lucide-react';
import {
  ChromeStar,
  LiquidChromeBlob,
  WireframeGlobe,
  WireframeOrbBackdrop,
} from './components/ChromeOrnaments';
import { StudioHUD } from './components/StudioHUD';
import { FingerGunSystem } from './engine/gunSystem';
import { HandTrackerEngine } from './engine/handTracker';
import { renderHandSkeleton } from './engine/skeletonRenderer';
import { EldritchSparkSystem, SparkEmitParams } from './engine/sparkSystem';
import { WebGLPortalRenderer } from './engine/webglPortal';
import {
  AppError,
  AppStatus,
  BW_PRESETS,
  BwModeId,
  RING_BW_THEME_PAIR,
  ShaderOrbInput,
  StudioControls,
  StudioMode,
  TOP_BW_THEME_PAIR,
  TelemetryState,
  computeCoverTransform,
} from './types';

const STUDIO_MODE_CYCLE: readonly StudioMode[] = ['box', 'strange', 'rasengan', 'gun'];

const DEFAULT_CONTROLS: StudioControls = {
  studioMode: 'box',
  bwMode: 0,
  contrast: 1.0,
  grain: 0.35,
  smoothing: 0.35,
  fxIntensity: 0.85,
  showSkeleton: true,
  showHud: true,
  invertPairing: false,
  frozen: false,
};

const INITIAL_TELEMETRY: TelemetryState = {
  fps: 0,
  videoWidth: 0,
  videoHeight: 0,
  handCount: 0,
  poseHint: 'SHOW HANDS',
  pinchArmed: [false, false],
  boxCrossed: false,
  topBoxActive: false,
  ringBoxActive: false,
  frameCount: 0,
  elapsedSeconds: 0,
  delegate: 'GPU',
  isRecording: false,
  recordingSeconds: 0,
};

const EMPTY_ORB: ShaderOrbInput = {
  center: { x: 0.5, y: 0.5 },
  radiusPx: 0,
  alpha: 0,
  spin: 0,
  energy: 0,
};

function makeTimestampSlug(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  );
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

export const App: React.FC = () => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const rendererRef = useRef<WebGLPortalRenderer | null>(null);
  const trackerRef = useRef<HandTrackerEngine | null>(null);
  const sparkSystemRef = useRef<EldritchSparkSystem>(new EldritchSparkSystem());
  const gunSystemRef = useRef<FingerGunSystem>(new FingerGunSystem());
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recordStartRef = useRef<number>(0);

  const controlsRef = useRef<StudioControls>(DEFAULT_CONTROLS);
  const canvasMetricsRef = useRef({ cssWidth: 1, cssHeight: 1, dpr: 1 });
  const isRecordingRef = useRef(false);

  const [status, setStatus] = useState<AppStatus>('idle');
  const [loadingStage, setLoadingStage] = useState('Initializing studio pipeline...');
  const [error, setError] = useState<AppError | null>(null);
  const [controls, setControls] = useState<StudioControls>(DEFAULT_CONTROLS);
  const [telemetry, setTelemetry] = useState<TelemetryState>(INITIAL_TELEMETRY);
  const [snapshotFlash, setSnapshotFlash] = useState(false);
  const [modeToast, setModeToast] = useState<string | null>(null);

  const showToast = useCallback((text: string) => {
    setModeToast(text);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setModeToast(null);
      toastTimerRef.current = null;
    }, 1350);
  }, []);

  const updateControls = useCallback((patch: Partial<StudioControls>) => {
    setControls((prev) => {
      const next = { ...prev, ...patch };
      if (patch.studioMode && patch.studioMode !== prev.studioMode) {
        sparkSystemRef.current.clear();
        gunSystemRef.current.clear();
      }
      controlsRef.current = next;
      return next;
    });
  }, []);

  const syncCanvasSize = useCallback(() => {
    const stage = stageRef.current;
    const glCanvas = glCanvasRef.current;
    const overlayCanvas = overlayCanvasRef.current;
    if (!stage || !glCanvas || !overlayCanvas) return;

    const rect = stage.getBoundingClientRect();
    const cssWidth = Math.max(1, Math.round(rect.width));
    const cssHeight = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const physWidth = Math.round(cssWidth * dpr);
    const physHeight = Math.round(cssHeight * dpr);

    canvasMetricsRef.current = { cssWidth, cssHeight, dpr };

    if (glCanvas.width !== physWidth || glCanvas.height !== physHeight) {
      glCanvas.width = physWidth;
      glCanvas.height = physHeight;
    }
    if (overlayCanvas.width !== physWidth || overlayCanvas.height !== physHeight) {
      overlayCanvas.width = physWidth;
      overlayCanvas.height = physHeight;
    }
  }, []);

  const stopRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
    isRecordingRef.current = false;
    setTelemetry((prev) => ({ ...prev, isRecording: false, recordingSeconds: 0 }));
  }, []);

  const cleanupSession = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }

    stopRecording();

    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    if (trackerRef.current) {
      trackerRef.current.dispose();
      trackerRef.current = null;
    }

    if (rendererRef.current) {
      rendererRef.current.dispose();
      rendererRef.current = null;
    }

    sparkSystemRef.current.clear();
    gunSystemRef.current.clear();
  }, [stopRecording]);

  const startSession = useCallback(async () => {
    cleanupSession();
    setError(null);
    setStatus('loading');

    const probeCanvas = document.createElement('canvas');
    const probeGl = probeCanvas.getContext('webgl2');
    if (!probeGl) {
      setError({
        code: 'webgl2',
        title: 'WebGL2 Unavailable',
        message:
          'Your browser or GPU driver does not support WebGL2, which is required for the real-time portal & Rasengan shaders.',
      });
      setStatus('error');
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError({
        code: 'device',
        title: 'Camera API Unsupported',
        message:
          'MediaDevices API is unavailable. Please open this app on localhost or over HTTPS in a modern browser.',
      });
      setStatus('error');
      return;
    }

    let stream: MediaStream;
    try {
      setLoadingStage('Requesting webcam access...');
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 60 },
        },
        audio: false,
      });
      streamRef.current = stream;
    } catch (err) {
      const domErr = err as DOMException;
      if (domErr?.name === 'NotAllowedError' || domErr?.name === 'PermissionDeniedError') {
        setError({
          code: 'permission',
          title: 'Camera Permission Denied',
          message:
            'Camera access was blocked. Allow webcam permissions in your browser address bar and retry.',
        });
      } else if (domErr?.name === 'NotFoundError' || domErr?.name === 'DevicesNotFoundError') {
        setError({
          code: 'device',
          title: 'No Camera Detected',
          message: 'No webcam was found on this device. Connect a camera and try again.',
        });
      } else {
        setError({
          code: 'unknown',
          title: 'Unable to Open Camera',
          message: domErr?.message || 'An unexpected error occurred while accessing the webcam.',
        });
      }
      setStatus('error');
      return;
    }

    const video = videoRef.current;
    if (!video) {
      cleanupSession();
      return;
    }

    try {
      video.srcObject = stream;
      await new Promise<void>((resolve, reject) => {
        const onLoaded = () => {
          video.removeEventListener('loadedmetadata', onLoaded);
          video.removeEventListener('error', onErr);
          resolve();
        };
        const onErr = () => {
          video.removeEventListener('loadedmetadata', onLoaded);
          video.removeEventListener('error', onErr);
          reject(new Error('Failed to load webcam metadata.'));
        };
        if (video.readyState >= 1) {
          resolve();
        } else {
          video.addEventListener('loadedmetadata', onLoaded);
          video.addEventListener('error', onErr);
        }
      });
      await video.play();
    } catch (err) {
      cleanupSession();
      setError({
        code: 'device',
        title: 'Video Stream Error',
        message: err instanceof Error ? err.message : 'Unable to start webcam playback.',
      });
      setStatus('error');
      return;
    }

    const glCanvas = glCanvasRef.current;
    if (!glCanvas) {
      cleanupSession();
      return;
    }

    try {
      setLoadingStage('Compiling WebGL2 portal, Dual Strange & Rasengan shaders...');
      syncCanvasSize();
      rendererRef.current = new WebGLPortalRenderer(glCanvas);
    } catch (err) {
      cleanupSession();
      setError({
        code: 'webgl2',
        title: 'WebGL2 Shader Initialization Failed',
        message:
          err instanceof Error ? err.message : 'Unable to initialize WebGL2 context.',
      });
      setStatus('error');
      return;
    }

    let delegate: 'GPU' | 'CPU' = 'GPU';
    try {
      setLoadingStage('Loading MediaPipe Hand Landmarker (WASM & model)...');
      const tracker = new HandTrackerEngine();
      delegate = await tracker.initialize();
      trackerRef.current = tracker;
    } catch (err) {
      cleanupSession();
      setError({
        code: 'mediapipe',
        title: 'MediaPipe Initialization Failed',
        message:
          err instanceof Error
            ? `${err.message}. Check your internet connection so the WASM & model files can load.`
            : 'Failed to load MediaPipe Hand Landmarker.',
      });
      setStatus('error');
      return;
    }

    setTelemetry({
      ...INITIAL_TELEMETRY,
      videoWidth: video.videoWidth,
      videoHeight: video.videoHeight,
      delegate,
    });
    setStatus('running');

    let lastFrameMs = performance.now();
    let fpsAccumulator = 0;
    let fpsFrames = 0;
    let measuredFps = 60;
    let totalFrames = 0;
    let elapsedSeconds = 0;
    let lastHudCommitMs = 0;

    const tick = (nowMs: number) => {
      const dt = Math.min(Math.max((nowMs - lastFrameMs) / 1000, 0.0001), 0.1);
      lastFrameMs = nowMs;

      const renderer = rendererRef.current;
      const tracker = trackerRef.current;
      const overlayCanvas = overlayCanvasRef.current;
      const activeGlCanvas = glCanvasRef.current;
      const activeVideo = videoRef.current;

      if (!renderer || !tracker || !overlayCanvas || !activeGlCanvas || !activeVideo) {
        return;
      }

      const overlayCtx = overlayCanvas.getContext('2d');
      const { cssWidth, cssHeight, dpr } = canvasMetricsRef.current;
      const physWidth = activeGlCanvas.width;
      const physHeight = activeGlCanvas.height;
      let cfg = controlsRef.current;

      const cover = computeCoverTransform(
        cssWidth,
        cssHeight,
        activeVideo.videoWidth,
        activeVideo.videoHeight,
      );

      let geometry;
      if (!cfg.frozen) {
        renderer.uploadVideoFrame(activeVideo);
        geometry = tracker.update(activeVideo, nowMs, cover, {
          studioMode: cfg.studioMode,
          smoothing: cfg.smoothing,
          invertPairing: cfg.invertPairing,
          dt,
          viewportWidth: cssWidth,
          viewportHeight: cssHeight,
        });
        totalFrames += 1;
        elapsedSeconds += dt;

        // Thumb + Index Air-Pinch: Right hand = Next, Left hand = Back
        if (geometry.colorStepTriggered !== 0) {
          const total = BW_PRESETS.length;
          const nextMode = ((cfg.bwMode + geometry.colorStepTriggered + total) %
            total) as BwModeId;
          const preset = BW_PRESETS[nextMode];
          updateControls({ bwMode: nextMode });
          cfg = controlsRef.current;
          const label =
            geometry.colorStepTriggered > 0
              ? `RIGHT PINCH → [${preset.key}] ${preset.name.toUpperCase()}`
              : `LEFT PINCH ← [${preset.key}] ${preset.name.toUpperCase()}`;
          showToast(label);
        }
      } else {
        geometry = tracker.buildGeometry(cover, cfg.invertPairing, cfg.studioMode);
      }

      const minCssDim = Math.max(Math.min(cssWidth, cssHeight), 1);

      let shaderEffect: -1 | 0 | 1 | 2 = -1;
      let orbs: [ShaderOrbInput, ShaderOrbInput] = [EMPTY_ORB, EMPTY_ORB];
      const sparkEmitters: SparkEmitParams[] = [];

      if (cfg.studioMode === 'box') {
        const hasAnyBox =
          (geometry.count >= 3 && geometry.boxAlpha > 0.004) ||
          (geometry.topCount >= 3 && geometry.topBoxAlpha > 0.004) ||
          (geometry.ringCount >= 3 && geometry.ringBoxAlpha > 0.004);
        shaderEffect = hasAnyBox ? 0 : -1;
      } else if (cfg.studioMode === 'strange') {
        const s0 = geometry.strangeHands[0];
        const s1 = geometry.strangeHands[1];
        const r0Css = s0.radiusNorm * minCssDim;
        const r1Css = s1.radiusNorm * minCssDim;
        shaderEffect = s0.alpha > 0.004 || s1.alpha > 0.004 ? 1 : -1;
        orbs = [
          {
            center: s0.center,
            radiusPx: r0Css * dpr,
            alpha: s0.alpha,
            spin: s0.spinAngle,
            energy: s0.energy,
          },
          {
            center: s1.center,
            radiusPx: r1Css * dpr,
            alpha: s1.alpha,
            spin: s1.spinAngle,
            energy: s1.energy,
          },
        ];
        sparkEmitters.push(
          {
            active: s0.alpha > 0.05,
            theme: 'eldritch',
            centerX: s0.center.x * cssWidth,
            centerY: s0.center.y * cssHeight,
            radiusCss: r0Css,
            alpha: s0.alpha,
            energy: s0.energy,
            intensity: cfg.fxIntensity,
            spinDir: 1,
          },
          {
            active: s1.alpha > 0.05,
            theme: 'eldritch',
            centerX: s1.center.x * cssWidth,
            centerY: s1.center.y * cssHeight,
            radiusCss: r1Css,
            alpha: s1.alpha,
            energy: s1.energy,
            intensity: cfg.fxIntensity,
            spinDir: -1,
          },
        );
      } else if (cfg.studioMode === 'rasengan') {
        const ras = geometry.rasengan;
        const rCss = ras.radiusNorm * minCssDim;
        shaderEffect = ras.alpha > 0.004 ? 2 : -1;
        orbs = [
          {
            center: ras.center,
            radiusPx: rCss * dpr,
            alpha: ras.alpha,
            spin: ras.spinAngle,
            energy: ras.energy,
          },
          EMPTY_ORB,
        ];
        sparkEmitters.push({
          active: ras.alpha > 0.05,
          theme: 'rasengan',
          centerX: ras.center.x * cssWidth,
          centerY: ras.center.y * cssHeight,
          radiusCss: rCss,
          alpha: ras.alpha,
          energy: ras.energy,
          intensity: cfg.fxIntensity,
          spinDir: 1,
        });
      }

      renderer.render(
        {
          time: nowMs / 1000,
          width: physWidth,
          height: physHeight,
          coverScale: cover,
          shaderEffect,
          poly: geometry.vertices,
          polyCount: geometry.count,
          portalAlpha: geometry.boxAlpha,
          topPoly: geometry.topVertices,
          topPolyCount: geometry.topCount,
          topPortalAlpha: geometry.topBoxAlpha,
          topBwMode: TOP_BW_THEME_PAIR[cfg.bwMode],
          ringPoly: geometry.ringVertices,
          ringPolyCount: geometry.ringCount,
          ringPortalAlpha: geometry.ringBoxAlpha,
          ringBwMode: RING_BW_THEME_PAIR[cfg.bwMode],
          orbs,
          fxIntensity: cfg.fxIntensity,
          bwMode: cfg.bwMode,
          contrast: cfg.contrast,
          grain: cfg.grain,
        },
        dpr,
      );

      const sparks = sparkSystemRef.current;
      const guns = gunSystemRef.current;

      if (!cfg.frozen) {
        sparks.update(dt, sparkEmitters);
        guns.update(dt, geometry.gunShooters, cssWidth, cssHeight, cfg.fxIntensity);
      }

      if (overlayCtx) {
        overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        overlayCtx.clearRect(0, 0, cssWidth, cssHeight);

        sparks.render(overlayCtx, dpr);
        guns.render(overlayCtx, dpr);

        renderHandSkeleton(
          overlayCtx,
          cssWidth,
          cssHeight,
          dpr,
          geometry.hands,
          cfg.showSkeleton,
          false,
          cfg.studioMode,
        );
      }

      if (isRecordingRef.current && recordCanvasRef.current) {
        const recCanvas = recordCanvasRef.current;
        const recCtx = recCanvas.getContext('2d');
        if (recCtx) {
          recCtx.drawImage(activeGlCanvas, 0, 0, recCanvas.width, recCanvas.height);
          recCtx.drawImage(overlayCanvas, 0, 0, recCanvas.width, recCanvas.height);
        }
      }

      fpsAccumulator += dt;
      fpsFrames += 1;
      if (fpsAccumulator >= 0.4) {
        measuredFps = Math.round(fpsFrames / fpsAccumulator);
        fpsAccumulator = 0;
        fpsFrames = 0;
      }

      if (nowMs - lastHudCommitMs >= 66) {
        lastHudCommitMs = nowMs;
        const recSec = isRecordingRef.current
          ? (nowMs - recordStartRef.current) / 1000
          : 0;
        setTelemetry({
          fps: measuredFps,
          videoWidth: activeVideo.videoWidth,
          videoHeight: activeVideo.videoHeight,
          handCount: geometry.handCount,
          poseHint: geometry.poseHint,
          pinchArmed: geometry.pinchArmed,
          boxCrossed: geometry.boxCrossed,
          topBoxActive: geometry.topCount >= 3 && geometry.topBoxAlpha > 0.15,
          ringBoxActive: geometry.ringCount >= 3 && geometry.ringBoxAlpha > 0.15,
          frameCount: totalFrames,
          elapsedSeconds,
          delegate,
          isRecording: isRecordingRef.current,
          recordingSeconds: recSec,
        });
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [cleanupSession, showToast, syncCanvasSize, updateControls]);

  const handleSnapshot = useCallback(() => {
    const glCanvas = glCanvasRef.current;
    const overlayCanvas = overlayCanvasRef.current;
    if (!glCanvas || !overlayCanvas) return;

    const out = document.createElement('canvas');
    out.width = glCanvas.width;
    out.height = glCanvas.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(glCanvas, 0, 0);
    ctx.drawImage(overlayCanvas, 0, 0);

    out.toBlob((blob) => {
      if (blob) {
        triggerDownload(blob, `hand-vision-${makeTimestampSlug()}.png`);
        setSnapshotFlash(true);
        window.setTimeout(() => setSnapshotFlash(false), 900);
      }
    }, 'image/png');
  }, []);

  const handleToggleRecord = useCallback(() => {
    if (isRecordingRef.current) {
      stopRecording();
      return;
    }

    const glCanvas = glCanvasRef.current;
    const overlayCanvas = overlayCanvasRef.current;
    if (!glCanvas || !overlayCanvas) return;

    const mimeType = pickRecorderMimeType();
    if (!mimeType) {
      setError({
        code: 'unknown',
        title: 'WebM Recording Unsupported',
        message: 'This browser does not support WebM MediaRecorder capture.',
      });
      return;
    }

    const recCanvas = document.createElement('canvas');
    recCanvas.width = glCanvas.width;
    recCanvas.height = glCanvas.height;
    const recCtx = recCanvas.getContext('2d');
    if (recCtx) {
      recCtx.drawImage(glCanvas, 0, 0);
      recCtx.drawImage(overlayCanvas, 0, 0);
    }
    recordCanvasRef.current = recCanvas;
    recordChunksRef.current = [];

    const stream = recCanvas.captureStream(60);
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 8_000_000,
    });

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        recordChunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = () => {
      const blob = new Blob(recordChunksRef.current, { type: mimeType });
      recordChunksRef.current = [];
      recordCanvasRef.current = null;
      mediaRecorderRef.current = null;
      if (blob.size > 0) {
        triggerDownload(blob, `hand-vision-${makeTimestampSlug()}.webm`);
      }
    };

    mediaRecorderRef.current = recorder;
    recordStartRef.current = performance.now();
    isRecordingRef.current = true;
    recorder.start(250);
    setTelemetry((prev) => ({ ...prev, isRecording: true, recordingSeconds: 0 }));
  }, [stopRecording]);

  useEffect(() => {
    syncCanvasSize();
    const stage = stageRef.current;
    const observer =
      typeof ResizeObserver !== 'undefined' && stage
        ? new ResizeObserver(() => syncCanvasSize())
        : null;

    if (observer && stage) {
      observer.observe(stage);
    }
    window.addEventListener('resize', syncCanvasSize);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', syncCanvasSize);
    };
  }, [syncCanvasSize]);

  useEffect(() => {
    if (status !== 'running') return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key >= '1' && e.key <= '6') {
        const id = (parseInt(e.key, 10) - 1) as BwModeId;
        updateControls({ bwMode: id });
      } else if (e.key === 'g' || e.key === 'G') {
        const idx = STUDIO_MODE_CYCLE.indexOf(controlsRef.current.studioMode);
        const nextMode = STUDIO_MODE_CYCLE[(idx + 1) % STUDIO_MODE_CYCLE.length];
        updateControls({ studioMode: nextMode });
      } else if (e.key === 'h' || e.key === 'H') {
        updateControls({ showHud: !controlsRef.current.showHud });
      } else if (e.key === 's' || e.key === 'S') {
        updateControls({ showSkeleton: !controlsRef.current.showSkeleton });
      } else if (e.key === 'b' || e.key === 'B') {
        updateControls({ invertPairing: !controlsRef.current.invertPairing });
      } else if (e.code === 'Space') {
        e.preventDefault();
        updateControls({ frozen: !controlsRef.current.frozen });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [status, updateControls]);

  useEffect(() => {
    return () => {
      cleanupSession();
    };
  }, [cleanupSession]);

  return (
    <main className="studio-viewport" ref={stageRef}>
      <video ref={videoRef} className="hidden-video" playsInline muted autoPlay />

      <canvas ref={glCanvasRef} className="stage-canvas gl-canvas" />
      <canvas ref={overlayCanvasRef} className="stage-canvas skeleton-canvas" />

      {status === 'running' && (
        <StudioHUD
          controls={controls}
          telemetry={telemetry}
          snapshotFlash={snapshotFlash}
          modeToast={modeToast}
          onUpdateControls={updateControls}
          onSnapshot={handleSnapshot}
          onToggleRecord={handleToggleRecord}
        />
      )}

      {status === 'idle' && (
        <div className="overlay-screen">
          <div className="cosmic-backdrop" aria-hidden="true">
            <div className="aurora-orb aurora-1" />
            <div className="aurora-orb aurora-2" />
            <div className="aurora-orb aurora-3" />
            <div className="perspective-grid" />
            <WireframeOrbBackdrop className="wireframe-orb-bg" />
            <div className="lens-flare flare-top-left" />
            <div className="lens-flare flare-mid-right" />
          </div>

          <div className="hero-shell">
            <LiquidChromeBlob className="hero-chrome-blob" />
            <ChromeStar size={34} className="hero-floating-star star-a" />
            <ChromeStar size={18} className="hero-floating-star star-b" />

            <div className="studio-card hero-card">
              <div className="card-header-strip">
                <div className="header-left-cluster">
                  <span className="window-dots" aria-hidden="true">
                    <span className="win-dot" />
                    <span className="win-dot" />
                    <span className="win-dot" />
                  </span>
                  <span className="hud-brand">
                    <ChromeStar size={14} className="brand-star" />
                    <span>SYS_OPTICS // v2.4</span>
                  </span>
                </div>
                <div className="header-right-cluster">
                  <span className="hud-chip hud-chip-holo">WEBGL2 + MEDIAPIPE</span>
                  <span className="hud-chip">60 FPS</span>
                </div>
              </div>

              <div className="hero-bento">
                {/* Left Column: Chrome Title, Holographic Preview & Filter Orbs */}
                <div className="hero-primary-col">
                  <div className="hero-eyebrow">
                    <span>// Y2K LIQUID CHROME INTERFACE</span>
                    <span className="eyebrow-dots" aria-hidden="true">
                      ••••
                    </span>
                  </div>

                  <h1 className="chrome-hero-title" data-text="HAND.VISION">
                    HAND.VISION
                  </h1>

                  <p className="card-desc">
                    Sculpt live optical portals in mid-air. Real-time WebGL2 shaders,
                    holographic chrome filters &amp; multi-finger spatial tracking.
                  </p>

                  {/* Holographic Slab Preview */}
                  <div className="holo-preview-slab">
                    <div className="holo-sheen" aria-hidden="true" />
                    <div className="gesture-frame">
                      <ChromeStar size={14} className="gesture-corner tl" />
                      <ChromeStar size={14} className="gesture-corner tr" />
                      <ChromeStar size={14} className="gesture-corner bl" />
                      <ChromeStar size={14} className="gesture-corner br" />
                      <div className="gesture-frame-inner">
                        <span className="gesture-tag">
                          {BW_PRESETS[controls.bwMode].name.toUpperCase()}
                        </span>
                        <span className="gesture-sub">4-FINGER OPTICAL PORTAL</span>
                      </div>
                    </div>

                    {/* Interactive Gradient Studies Filter Orbs */}
                    <div className="gradient-studies-bar">
                      <span className="studies-label">FILTERS</span>
                      <div className="studies-orbs">
                        {BW_PRESETS.map((preset) => {
                          const selected = controls.bwMode === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              className={`study-orb-btn ${selected ? 'selected' : ''}`}
                              style={{ background: preset.swatch }}
                              onClick={() =>
                                updateControls({ bwMode: preset.id as BwModeId })
                              }
                              title={`Start with ${preset.name}: ${preset.description}`}
                              aria-label={`Select ${preset.name} filter`}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <button type="button" className="primary-btn" onClick={startSession}>
                    <span className="primary-btn-sheen" aria-hidden="true" />
                    <Camera size={16} />
                    <span>Initialize Optics // Enable Camera</span>
                    <ArrowRight size={15} />
                  </button>
                </div>

                {/* Right Column: System Overview Glass Panel */}
                <div className="hero-overview-col">
                  <div className="overview-panel">
                    <div className="overview-head">
                      <div>
                        <div className="overview-kicker">SYSTEM OVERVIEW</div>
                        <div className="overview-sub">
                          4 DEDICATED MODES · ZERO POSE CONFLICT
                        </div>
                      </div>
                      <WireframeGlobe size={22} className="overview-globe" />
                    </div>

                    <div className="overview-list">
                      <button
                        type="button"
                        className={`overview-row ${controls.studioMode === 'box' ? 'selected' : ''}`}
                        onClick={() => updateControls({ studioMode: 'box' })}
                      >
                        <span className="overview-num">01</span>
                        <div className="overview-copy">
                          <span className="overview-name">
                            <Frame size={12} /> 4-PT BOX
                          </span>
                          <span className="overview-detail">
                            Thumb+Index portal · Middle &amp; Ring stack 3 filters · Air-pinch L/R
                          </span>
                        </div>
                        <ArrowRight size={13} className="overview-arrow" />
                      </button>

                      <button
                        type="button"
                        className={`overview-row ${controls.studioMode === 'strange' ? 'selected' : ''}`}
                        onClick={() => updateControls({ studioMode: 'strange' })}
                      >
                        <span className="overview-num">02</span>
                        <div className="overview-copy">
                          <span className="overview-name">
                            <Flame size={12} /> DR. STRANGE
                          </span>
                          <span className="overview-detail">
                            Dual-hand fiery Eldritch rings with optical shader cores
                          </span>
                        </div>
                        <ArrowRight size={13} className="overview-arrow" />
                      </button>

                      <button
                        type="button"
                        className={`overview-row ${controls.studioMode === 'rasengan' ? 'selected' : ''}`}
                        onClick={() => updateControls({ studioMode: 'rasengan' })}
                      >
                        <span className="overview-num">03</span>
                        <div className="overview-copy">
                          <span className="overview-name">
                            <Orbit size={12} /> RASENGAN
                          </span>
                          <span className="overview-detail">
                            2-hand 3D swirling chakra orb that scales with palm distance
                          </span>
                        </div>
                        <ArrowRight size={13} className="overview-arrow" />
                      </button>

                      <button
                        type="button"
                        className={`overview-row ${controls.studioMode === 'gun' ? 'selected' : ''}`}
                        onClick={() => updateControls({ studioMode: 'gun' })}
                      >
                        <span className="overview-num">04</span>
                        <div className="overview-copy">
                          <span className="overview-name">
                            <Crosshair size={12} /> FINGER GUN
                          </span>
                          <span className="overview-detail">
                            2-finger laser blaster · Drop thumb or flick up to fire
                          </span>
                        </div>
                        <ArrowRight size={13} className="overview-arrow" />
                      </button>
                    </div>

                    <div className="overview-footer">
                      <div className="barcode-strip" aria-hidden="true" />
                      <div className="overview-meta-row">
                        <span>DS.2026 // LIQUID CHROME</span>
                        <ChromeStar size={12} />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {status === 'loading' && (
        <div className="overlay-screen">
          <div className="cosmic-backdrop" aria-hidden="true">
            <div className="aurora-orb aurora-1" />
            <div className="aurora-orb aurora-2" />
            <WireframeOrbBackdrop className="wireframe-orb-bg" />
          </div>
          <div className="studio-card compact-card">
            <div className="card-header-strip">
              <div className="header-left-cluster">
                <span className="window-dots" aria-hidden="true">
                  <span className="win-dot" />
                  <span className="win-dot" />
                  <span className="win-dot" />
                </span>
                <span className="hud-brand">
                  <ChromeStar size={14} className="brand-star" />
                  <span className="chrome-wordmark">HAND.VISION</span>
                </span>
              </div>
              <span className="hud-chip hud-chip-warn">BOOTING</span>
            </div>
            <div className="card-body center-body">
              <div className="chrome-loader-ring" aria-hidden="true">
                <ChromeStar size={20} className="loader-star" />
              </div>
              <p className="loading-stage">{loadingStage}</p>
              <p className="loading-sub">
                Loading MediaPipe Hand Landmarker WASM &amp; compiling WebGL2 liquid
                chrome shaders.
              </p>
            </div>
          </div>
        </div>
      )}

      {status === 'error' && error && (
        <div className="overlay-screen">
          <div className="cosmic-backdrop" aria-hidden="true">
            <div className="aurora-orb aurora-1" />
            <div className="aurora-orb aurora-3" />
          </div>
          <div className="studio-card compact-card">
            <div className="card-header-strip">
              <div className="header-left-cluster">
                <span className="window-dots" aria-hidden="true">
                  <span className="win-dot" />
                  <span className="win-dot" />
                  <span className="win-dot" />
                </span>
                <span className="hud-brand">
                  <span className="hud-brand-dot error-dot" />
                  <span className="chrome-wordmark">HAND.VISION</span>
                </span>
              </div>
              <span className="hud-chip hud-chip-err">FAULT</span>
            </div>
            <div className="card-body center-body">
              <div className="error-badge-orb">
                <AlertTriangle size={24} className="error-icon" />
              </div>
              <h2 className="error-title">{error.title}</h2>
              <p className="card-desc">{error.message}</p>
              <button type="button" className="primary-btn" onClick={startSession}>
                <span className="primary-btn-sheen" aria-hidden="true" />
                <RefreshCw size={15} />
                <span>Retry Initialization</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};

export default App;
