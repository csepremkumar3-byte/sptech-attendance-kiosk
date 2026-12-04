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
  const previousFrames = useRef<number[][]>([]);
  const eyeHistoryRef = useRef<{ openness: number; time: number }[]>([]);
  const hasCapturedRef = useRef(false);
  const alignedFramesRef = useRef(0);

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

        // Capture when steady in oval (~1 second) or upon natural blink
        const isSteady = alignedFramesRef.current >= 7;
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
  }, [stream, isScanning, scanStatus, blinkPrompt, onFaceCaptured]);

  const handleManualCapture = () => {
    if (videoRef.current && canvasRef.current && isScanning && scanStatus === 'idle') {
      hasCapturedRef.current = true;
      const res = extractFaceBiometrics(videoRef.current, canvasRef.current, previousFrames.current);
      onFaceCaptured(res);
    }
  };

  // Ring & Guidance States (clean, formal wording — zero technical names)
  let ringClasses = 'border-[#1A73C7] ring-4 ring-[#1A73C7]/40';
  let badgeClasses = 'bg-[#1A73C7]/90 text-white border-sky-400';
  let displayMessage = 'Position your face inside the oval';

  if (scanStatus === 'success') {
    ringClasses = 'border-[#2FA84F] ring-6 ring-[#2FA84F]/60';
    badgeClasses = 'bg-[#2FA84F] text-white border-emerald-300 shadow-lg';
    displayMessage = statusBannerText || (matchedEmployeeName ? `Recorded — ${matchedEmployeeName}` : 'Attendance Recorded');
  } else if (scanStatus === 'cooldown') {
    ringClasses = 'border-amber-500 ring-6 ring-amber-500/60';
    badgeClasses = 'bg-amber-600 text-white border-amber-300 shadow-lg';
    displayMessage = statusBannerText || (matchedEmployeeName ? `Already Punched — ${matchedEmployeeName}` : 'Already Punched');
  } else if (scanStatus === 'failure') {
    ringClasses = 'border-rose-600 ring-6 ring-rose-600/60';
    badgeClasses = 'bg-rose-600 text-white border-rose-400 shadow-lg';
    displayMessage = errorMessage || 'Face not recognized. Please try again.';
  } else if (scanStatus === 'scanning') {
    ringClasses = 'border-amber-400 ring-6 ring-amber-400/60 animate-pulse';
    badgeClasses = 'bg-amber-600 text-white border-amber-300';
    displayMessage = 'Verifying...';
  } else if (!isScanning) {
    ringClasses = 'border-slate-400 ring-4 ring-slate-400/40';
    badgeClasses = 'bg-slate-700/90 text-white border-slate-500';
    displayMessage = 'Preparing for next person...';
  } else if (detectionState?.lightingStatus === 'too_dark') {
    ringClasses = 'border-amber-500 ring-4 ring-amber-500/50';
    badgeClasses = 'bg-amber-600 text-white border-amber-400';
    displayMessage = 'Lighting is low — please face the light';
  } else if (blinkPrompt === 'confirmed') {
    ringClasses = 'border-[#2FA84F] ring-6 ring-[#2FA84F]/60';
    badgeClasses = 'bg-emerald-600 text-white border-emerald-300';
    displayMessage = 'Hold steady...';
  } else if (alignedFramesRef.current > 2) {
    ringClasses = 'border-sky-400 ring-6 ring-sky-400/60';
    badgeClasses = 'bg-sky-600 text-white border-sky-300';
    displayMessage = 'Hold steady or blink';
  }

  return (
    <div className="relative w-full max-w-sm sm:max-w-md mx-auto aspect-3/4 sm:aspect-4/3 rounded-3xl overflow-hidden bg-slate-950 border border-slate-800 shadow-xl select-none">
      <canvas ref={canvasRef} className="hidden" />

      {cameraError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-900 text-slate-100 space-y-3 z-30">
          <div className="w-12 h-12 rounded-full bg-rose-950/80 border-2 border-rose-500 flex items-center justify-center text-rose-400 font-bold text-xl">
            !
          </div>
          <p className="font-semibold text-sm max-w-xs">{cameraError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-5 py-2.5 bg-[#1A73C7] hover:bg-[#0F4C81] text-white rounded-xl text-xs font-bold transition shadow-md cursor-pointer active:scale-95"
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

          <div className="absolute inset-0 bg-black/35 pointer-events-none" />

          {/* Centered Oval Guide */}
          <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center p-4">
            <div className="relative -top-2 z-20 transition-all duration-200" aria-live="polite">
              <div
                className={`px-4 py-1.5 rounded-full border text-xs sm:text-sm font-semibold shadow-lg backdrop-blur-md transition-all duration-200 ${badgeClasses}`}
              >
                <span>{displayMessage}</span>
              </div>
            </div>

            <div
              onClick={handleManualCapture}
              className={`w-60 h-76 sm:w-68 sm:h-84 rounded-[50%] border-4 transition-all duration-300 relative flex flex-col items-center justify-between p-4 pointer-events-auto cursor-pointer ${ringClasses}`}
              style={{
                boxShadow:
                  scanStatus === 'success'
                    ? '0 0 40px rgba(47, 168, 79, 0.65)'
                    : scanStatus === 'cooldown'
                    ? '0 0 35px rgba(245, 158, 11, 0.65)'
                    : scanStatus === 'failure'
                    ? '0 0 40px rgba(225, 29, 72, 0.65)'
                    : scanStatus === 'scanning'
                    ? '0 0 30px rgba(245, 158, 11, 0.6)'
                    : '0 0 22px rgba(26, 115, 199, 0.45)',
              }}
            >
              <div className="absolute top-4 left-1/2 -translate-x-1/2 w-6 h-0.5 bg-white/35 rounded-full" />
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-6 h-0.5 bg-white/35 rounded-full" />
              <div className="absolute left-4 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-white/35 rounded-full" />
              <div className="absolute right-4 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-white/35 rounded-full" />

              <div className="mt-1">
                <span className="text-[11px] font-medium px-3 py-1 rounded-full bg-black/55 backdrop-blur-md text-white/90 border border-white/15">
                  {scanStatus === 'success'
                    ? 'Confirmed'
                    : scanStatus === 'cooldown'
                    ? 'Already Recorded'
                    : scanStatus === 'failure'
                    ? 'Try Again'
                    : scanStatus === 'scanning'
                    ? 'Please Wait'
                    : 'Align Face'}
                </span>
              </div>

              <div className="mb-1" />
            </div>
          </div>

          {/* Bottom Controls */}
          <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between px-4 py-2 bg-slate-900/85 backdrop-blur-md rounded-2xl border border-slate-800 shadow-lg text-xs">
            <div className="flex items-center space-x-2">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  scanStatus === 'success'
                    ? 'bg-[#2FA84F]'
                    : scanStatus === 'cooldown'
                    ? 'bg-amber-400'
                    : scanStatus === 'failure'
                    ? 'bg-rose-500'
                    : scanStatus === 'scanning'
                    ? 'bg-amber-400 animate-ping'
                    : isScanning
                    ? 'bg-[#1A73C7]'
                    : 'bg-slate-400'
                }`}
              />
              <span className="text-slate-200 font-medium text-[11px]">
                {scanStatus === 'success'
                  ? 'Attendance recorded'
                  : scanStatus === 'cooldown'
                  ? 'Already recorded'
                  : scanStatus === 'scanning'
                  ? 'Verifying...'
                  : scanStatus === 'failure'
                  ? 'Please try again'
                  : isScanning
                  ? 'Ready'
                  : 'Please wait...'}
              </span>
            </div>

            <button
              type="button"
              onClick={handleManualCapture}
              disabled={!isScanning || scanStatus === 'scanning' || scanStatus === 'success' || scanStatus === 'cooldown'}
              className="px-3.5 py-1.5 bg-[#1A73C7] hover:bg-[#0F4C81] disabled:opacity-40 text-white rounded-xl font-semibold text-xs transition cursor-pointer shadow-sm active:scale-95"
            >
              Tap to Punch
            </button>
          </div>
        </>
      )}
    </div>
  );
};
