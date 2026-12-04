import React, { useRef, useEffect, useState } from 'react';
import { extractFaceBiometrics, FaceDetectionResult } from '../face-ai/faceEngine';

interface CameraViewProps {
  onFaceCaptured: (result: FaceDetectionResult) => void;
  isScanning?: boolean;
  autoCaptureOnReady?: boolean;
  scanStatus?: 'idle' | 'scanning' | 'success' | 'cooldown' | 'failure';
  matchedEmployeeName?: string | null;
  statusBannerText?: string | null;
  errorMessage?: string | null;
}

export const CameraView: React.FC<CameraViewProps> = ({
  onFaceCaptured,
  isScanning = true,
  autoCaptureOnReady = true,
  scanStatus = 'idle',
  matchedEmployeeName = null,
  statusBannerText = null,
  errorMessage = null,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [detectionState, setDetectionState] = useState<FaceDetectionResult | null>(null);
  const [blinkPrompt, setBlinkPrompt] = useState<'idle' | 'looking' | 'blinking' | 'confirmed'>('idle');
  const [regCountdown, setRegCountdown] = useState<number | null>(null);
  const previousFrames = useRef<number[][]>([]);
  const eyeHistoryRef = useRef<{ openness: number; time: number }[]>([]);
  const hasCapturedRef = useRef(false);
  const alignedFramesRef = useRef(0);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    let activeStream: MediaStream | null = null;

    async function initCamera() {
      try {
        setCameraError(null);
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError('Camera access requires a secure connection (HTTPS).');
          return;
        }
        const mediaStream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
            facingMode: 'user',
          },
          audio: false,
        });

        activeStream = mediaStream;
        setStream(mediaStream);
        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
          videoRef.current.play().catch(console.error);
        }
      } catch (err: any) {
        console.warn('Camera access error:', err);
        setCameraError('Please allow camera permission on this device.');
      }
    }

    initCamera();

    return () => {
      if (countdownTimerRef.current) {
        clearInterval(countdownTimerRef.current);
      }
      if (activeStream) {
        activeStream.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  // Reset capture state when scanning resumes
  useEffect(() => {
    if (isScanning && scanStatus === 'idle') {
      hasCapturedRef.current = false;
      alignedFramesRef.current = 0;
      setBlinkPrompt('idle');
      eyeHistoryRef.current = [];
    }
  }, [isScanning, scanStatus]);

  // Real-time frame tracking loop
  useEffect(() => {
    if (!stream || !isScanning || scanStatus !== 'idle') return;

    const intervalId = setInterval(() => {
      if (!videoRef.current || !canvasRef.current || videoRef.current.readyState < 2) return;

      const result = extractFaceBiometrics(
        videoRef.current,
        canvasRef.current,
        previousFrames.current
      );

      setDetectionState(result);

      // In Registration Mode (autoCaptureOnReady === false), NEVER auto-snap quickly;
      // let HR/Admin position the employee steadily and trigger the 3-second guided capture.
      if (!autoCaptureOnReady) {
        return;
      }

      if (result.lightingStatus !== 'too_dark') {
        alignedFramesRef.current++;

        if (result.eyeOpenness !== undefined) {
          const now = Date.now();
          eyeHistoryRef.current.push({ openness: result.eyeOpenness, time: now });
          if (eyeHistoryRef.current.length > 7) eyeHistoryRef.current.shift();

          if (eyeHistoryRef.current.length >= 3) {
            const hist = eyeHistoryRef.current;
            const current = hist[hist.length - 1].openness;
            const minRecent = Math.min(...hist.map((h) => h.openness));
            const maxRecent = Math.max(...hist.map((h) => h.openness));

            if (maxRecent >= 0.30 && minRecent <= 0.20 && current >= 0.25) {
              setBlinkPrompt('confirmed');
            } else if (minRecent <= 0.22 && current < 0.25) {
              setBlinkPrompt('blinking');
            } else {
              setBlinkPrompt('looking');
            }
          }
        }

        // Kiosk Auto-Capture: steady in oval (~1.2s) or confirmed natural blink
        const isSteady = alignedFramesRef.current >= 8;
        const didBlink = blinkPrompt === 'confirmed';

        if ((isSteady || didBlink) && !hasCapturedRef.current && scanStatus === 'idle') {
          hasCapturedRef.current = true;
          onFaceCaptured(result);
        }
      } else {
        alignedFramesRef.current = 0;
        setBlinkPrompt('idle');
      }
    }, 150);

    return () => clearInterval(intervalId);
  }, [stream, isScanning, autoCaptureOnReady, scanStatus, blinkPrompt, onFaceCaptured]);

  const executeCaptureNow = () => {
    if (videoRef.current && canvasRef.current) {
      hasCapturedRef.current = true;
      const res = extractFaceBiometrics(videoRef.current, canvasRef.current, previousFrames.current);
      onFaceCaptured(res);
    }
  };

  // Manual trigger:
  // - In Registration mode (autoCaptureOnReady === false): runs a calm 3-2-1 steady countdown before snapping
  // - In Kiosk mode (autoCaptureOnReady === true): captures immediately
  const handleManualCapture = () => {
    if (!videoRef.current || !canvasRef.current || !isScanning || scanStatus !== 'idle') return;
    if (regCountdown !== null) return;

    if (!autoCaptureOnReady) {
      let count = 3;
      setRegCountdown(count);
      countdownTimerRef.current = setInterval(() => {
        count -= 1;
        if (count > 0) {
          setRegCountdown(count);
        } else {
          if (countdownTimerRef.current) {
            clearInterval(countdownTimerRef.current);
            countdownTimerRef.current = null;
          }
          setRegCountdown(null);
          executeCaptureNow();
        }
      }, 950);
      return;
    }

    executeCaptureNow();
  };

  // Calm, low-sharpness ring & guidance styles
  let ringClasses = 'border-sky-500/80 ring-4 ring-sky-500/20';
  let badgeClasses = 'bg-slate-900/75 text-white border-white/15';
  let displayMessage = autoCaptureOnReady
    ? 'Position face inside the oval'
    : 'Position face steadily, then click Capture Face';

  if (regCountdown !== null) {
    ringClasses = 'border-emerald-400 ring-4 ring-emerald-400/30';
    badgeClasses = 'bg-emerald-700/90 text-white border-emerald-300/40';
    displayMessage = `Hold still — capturing in ${regCountdown}...`;
  } else if (scanStatus === 'success') {
    ringClasses = 'border-emerald-500 ring-4 ring-emerald-500/30';
    badgeClasses = 'bg-emerald-600/95 text-white border-emerald-300/40';
    displayMessage = statusBannerText || (matchedEmployeeName ? `Recorded — ${matchedEmployeeName}` : 'Attendance Recorded');
  } else if (scanStatus === 'cooldown') {
    ringClasses = 'border-amber-400 ring-4 ring-amber-400/30';
    badgeClasses = 'bg-amber-600/95 text-white border-amber-300/40';
    displayMessage = statusBannerText || (matchedEmployeeName ? `Already Punched — ${matchedEmployeeName}` : 'Already Punched');
  } else if (scanStatus === 'failure') {
    ringClasses = 'border-rose-500 ring-4 ring-rose-500/30';
    badgeClasses = 'bg-rose-600/95 text-white border-rose-300/40';
    displayMessage = errorMessage || 'Face not recognized. Please try again.';
  } else if (scanStatus === 'scanning') {
    ringClasses = 'border-amber-400 ring-4 ring-amber-400/25 animate-pulse';
    badgeClasses = 'bg-amber-600/90 text-white border-amber-300/40';
    displayMessage = 'Verifying...';
  } else if (!isScanning) {
    ringClasses = 'border-slate-400/70 ring-4 ring-slate-400/15';
    badgeClasses = 'bg-slate-800/80 text-white border-white/15';
    displayMessage = 'Preparing for next person...';
  } else if (detectionState?.lightingStatus === 'too_dark') {
    ringClasses = 'border-amber-400 ring-4 ring-amber-400/25';
    badgeClasses = 'bg-amber-700/90 text-white border-amber-300/40';
    displayMessage = 'Lighting is low — please face a light source';
  } else if (autoCaptureOnReady && blinkPrompt === 'confirmed') {
    ringClasses = 'border-emerald-400 ring-4 ring-emerald-400/30';
    badgeClasses = 'bg-emerald-700/90 text-white border-emerald-300/40';
    displayMessage = 'Hold steady...';
  } else if (autoCaptureOnReady && alignedFramesRef.current > 2) {
    ringClasses = 'border-sky-400 ring-4 ring-sky-400/25';
    badgeClasses = 'bg-sky-700/85 text-white border-sky-300/30';
    displayMessage = 'Hold steady or blink';
  }

  return (
    <div className="relative w-full max-w-sm sm:max-w-md mx-auto aspect-3/4 sm:aspect-4/3 rounded-3xl overflow-hidden bg-slate-900 border border-slate-200/80 shadow-md select-none">
      <canvas ref={canvasRef} className="hidden" />

      {cameraError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-900 text-slate-100 space-y-3 z-30">
          <div className="w-12 h-12 rounded-full bg-rose-950/80 border border-rose-500/60 flex items-center justify-center text-rose-300 font-bold text-xl">
            !
          </div>
          <p className="font-medium text-sm max-w-xs">{cameraError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-5 py-2.5 bg-[#1A73C7] hover:bg-[#0F4C81] text-white rounded-xl text-xs font-semibold transition shadow-xs cursor-pointer active:scale-95"
          >
            Retry Camera
          </button>
        </div>
      ) : (
        <>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover transform scale-x-[-1]"
          />

          <div className="absolute inset-0 bg-slate-950/25 pointer-events-none" />

          {/* Centered Oval Guide */}
          <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center p-4">
            <div className="relative -top-2 z-20 transition-all duration-200" aria-live="polite">
              <div
                className={`px-4 py-1.5 rounded-full border text-xs font-medium shadow-sm backdrop-blur-md transition-all duration-200 ${badgeClasses}`}
              >
                <span>{displayMessage}</span>
              </div>
            </div>

            <div
              onClick={handleManualCapture}
              className={`w-56 h-72 sm:w-64 sm:h-80 rounded-[50%] border-[3px] transition-all duration-300 relative flex flex-col items-center justify-center p-4 pointer-events-auto cursor-pointer ${ringClasses}`}
            >
              <div className="absolute top-4 left-1/2 -translate-x-1/2 w-5 h-0.5 bg-white/30 rounded-full" />
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-5 h-0.5 bg-white/30 rounded-full" />
              <div className="absolute left-4 top-1/2 -translate-y-1/2 w-0.5 h-5 bg-white/30 rounded-full" />
              <div className="absolute right-4 top-1/2 -translate-y-1/2 w-0.5 h-5 bg-white/30 rounded-full" />

              {/* Calm 3-2-1 countdown overlay during face registration */}
              {regCountdown !== null && (
                <div className="w-16 h-16 rounded-full bg-slate-900/75 border border-white/30 backdrop-blur-md flex items-center justify-center text-white text-3xl font-bold shadow-lg">
                  {regCountdown}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Controls */}
          <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between px-4 py-2 bg-slate-900/80 backdrop-blur-md rounded-2xl border border-white/10 shadow-sm text-xs">
            <div className="flex items-center space-x-2">
              <span
                className={`w-2 h-2 rounded-full ${
                  regCountdown !== null
                    ? 'bg-emerald-400 animate-ping'
                    : scanStatus === 'success'
                    ? 'bg-emerald-400'
                    : scanStatus === 'cooldown'
                    ? 'bg-amber-400'
                    : scanStatus === 'failure'
                    ? 'bg-rose-400'
                    : scanStatus === 'scanning'
                    ? 'bg-amber-400 animate-ping'
                    : isScanning
                    ? 'bg-sky-400'
                    : 'bg-slate-400'
                }`}
              />
              <span className="text-slate-200 font-medium text-[11px]">
                {regCountdown !== null
                  ? `Hold still (${regCountdown}s)`
                  : scanStatus === 'success'
                  ? 'Attendance recorded'
                  : scanStatus === 'cooldown'
                  ? 'Already recorded'
                  : scanStatus === 'scanning'
                  ? 'Verifying...'
                  : scanStatus === 'failure'
                  ? 'Please try again'
                  : isScanning
                  ? (autoCaptureOnReady ? 'Ready' : 'Align face steadily')
                  : 'Please wait...'}
              </span>
            </div>

            <button
              type="button"
              onClick={handleManualCapture}
              disabled={
                !isScanning ||
                regCountdown !== null ||
                scanStatus === 'scanning' ||
                scanStatus === 'success' ||
                scanStatus === 'cooldown'
              }
              className="px-3.5 py-1.5 bg-[#1A73C7] hover:bg-[#0F4C81] disabled:opacity-40 text-white rounded-xl font-semibold text-xs transition cursor-pointer shadow-2xs active:scale-95"
            >
              {autoCaptureOnReady ? 'Tap to Punch' : (regCountdown !== null ? `Capturing (${regCountdown})...` : 'Capture Face')}
            </button>
          </div>
        </>
      )}
    </div>
  );
};
