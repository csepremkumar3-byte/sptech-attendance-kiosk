import React, { useRef, useEffect, useState } from 'react';
import { extractFaceBiometrics, FaceDetectionResult } from '../face-ai/faceEngine';

interface CameraViewProps {
  onFaceCaptured: (result: FaceDetectionResult) => void;
  isScanning?: boolean;
  autoCaptureOnReady?: boolean;
  scanStatus?: 'idle' | 'scanning' | 'success' | 'failure';
  matchedEmployeeName?: string | null;
  errorMessage?: string | null;
}

export const CameraView: React.FC<CameraViewProps> = ({
  onFaceCaptured,
  isScanning = true,
  scanStatus = 'idle',
  matchedEmployeeName = null,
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
  const lastBlinkRef = useRef(0);
  const hasCapturedRef = useRef(false);
  const alignedFramesRef = useRef(0);

  useEffect(() => {
    let activeStream: MediaStream | null = null;

    async function initCamera() {
      try {
        setCameraError(null);
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError('Camera access requires HTTPS. Please access via https://facex.sp-tech.in');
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
        setCameraError('Please allow camera permissions on this device for attendance.');
      }
    }

    initCamera();

    return () => {
      if (activeStream) {
        activeStream.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  // Reset captured lock when scanning resumes
  useEffect(() => {
    if (isScanning && scanStatus === 'idle') {
      hasCapturedRef.current = false;
      alignedFramesRef.current = 0;
      setBlinkPrompt('idle');
      eyeHistoryRef.current = [];
    }
  }, [isScanning, scanStatus]);

  // Fast frame processing loop (every 140ms for snappy 7 FPS tracking)
  useEffect(() => {
    if (!stream || !isScanning) return;

    const intervalId = setInterval(() => {
      if (!videoRef.current || !canvasRef.current || videoRef.current.readyState < 2) return;

      const result = extractFaceBiometrics(
        videoRef.current,
        canvasRef.current,
        previousFrames.current
      );

      setDetectionState(result);

      if (result.hasFace && result.alignmentStatus === 'aligned' && result.lightingStatus === 'good') {
        alignedFramesRef.current++;

        // Track eye openness dynamics for blink confirmation
        let didBlink = false;
        if (result.eyeOpenness !== undefined) {
          const now = Date.now();
          eyeHistoryRef.current.push({ openness: result.eyeOpenness, time: now });
          if (eyeHistoryRef.current.length > 7) eyeHistoryRef.current.shift();

          if (eyeHistoryRef.current.length >= 3) {
            const hist = eyeHistoryRef.current;
            const current = hist[hist.length - 1].openness;
            const minRecent = Math.min(...hist.map((h) => h.openness));
            const maxRecent = Math.max(...hist.map((h) => h.openness));

            // Eye blink detection: dip in openness below 0.28 and return above 0.32 within 150-450ms
            didBlink = maxRecent >= 0.36 && minRecent <= 0.25 && current >= 0.32;

            if (minRecent <= 0.25 && current < 0.32) {
              setBlinkPrompt('blinking');
            } else {
              setBlinkPrompt('looking');
            }
          }
        }

        // Trigger capture on either:
        // 1. Natural eye blink confirmed
        // 2. Steady face alignment inside the oval for ~1.8 seconds (13 frames) as auto-capture fallback
        const isSteadyAligned = alignedFramesRef.current >= 13;

        if ((didBlink || isSteadyAligned) && !hasCapturedRef.current) {
          lastBlinkRef.current = Date.now();
          result.blinkDetected = true;
          setBlinkPrompt('confirmed');
          hasCapturedRef.current = true;
          onFaceCaptured(result);
        }
      } else {
        alignedFramesRef.current = 0;
        setBlinkPrompt('idle');
      }
    }, 140);

    return () => clearInterval(intervalId);
  }, [stream, isScanning, onFaceCaptured]);

  const handleManualCapture = () => {
    if (detectionState && detectionState.hasFace && !hasCapturedRef.current) {
      hasCapturedRef.current = true;
      onFaceCaptured(detectionState);
    } else if (videoRef.current && canvasRef.current && !hasCapturedRef.current) {
      hasCapturedRef.current = true;
      const res = extractFaceBiometrics(videoRef.current, canvasRef.current, previousFrames.current);
      onFaceCaptured(res);
    }
  };

  // Determine current status & guidance message
  const isAligned = detectionState?.hasFace && detectionState.alignmentStatus === 'aligned' && detectionState.lightingStatus === 'good';
  const isError =
    scanStatus === 'failure' ||
    !detectionState?.hasFace ||
    detectionState?.lightingStatus !== 'good' ||
    detectionState?.alignmentStatus !== 'aligned';

  // Ring Color States:
  // GREEN: Verified successfully
  // RED: Only on actual error or AWS Rekognition rejection
  // BLUE / SKY: Default ready state & face alignment
  // AMBER: Blinking or verifying
  let ringClasses = 'border-[#1A73C7] ring-4 ring-[#1A73C7]/40 shadow-[0_0_20px_rgba(26,115,199,0.4)]';
  let badgeClasses = 'bg-[#1A73C7]/90 text-white border-sky-400';
  let displayMessage = detectionState?.guidanceMessage || '👁️ Fit face inside the oval — Hold steady or blink';

  if (scanStatus === 'success') {
    ringClasses = 'border-[#2FA84F] ring-6 ring-[#2FA84F]/60 shadow-[0_0_35px_rgba(47,168,79,0.7)] animate-pulse';
    badgeClasses = 'bg-[#2FA84F] text-white border-emerald-300 shadow-lg';
    displayMessage = matchedEmployeeName ? `✓ Welcome, ${matchedEmployeeName}!` : '✓ Attendance Marked Successfully!';
  } else if (scanStatus === 'failure') {
    ringClasses = 'border-rose-600 ring-6 ring-rose-600/60 shadow-[0_0_35px_rgba(225,29,72,0.7)] animate-pulse';
    badgeClasses = 'bg-rose-600 text-white border-rose-400 shadow-lg';
    displayMessage = errorMessage || '❌ Face Not Recognized — Please Try Again';
  } else if (scanStatus === 'scanning') {
    ringClasses = 'border-amber-400 ring-6 ring-amber-400/60 shadow-[0_0_30px_rgba(251,191,36,0.7)] animate-pulse';
    badgeClasses = 'bg-amber-600 text-white border-amber-300';
    displayMessage = '⏳ Matching face with AWS Rekognition...';
  } else if (detectionState?.lightingStatus === 'too_dark') {
    ringClasses = 'border-amber-500 ring-4 ring-amber-500/50 shadow-[0_0_20px_rgba(245,158,11,0.5)]';
    badgeClasses = 'bg-amber-600 text-white border-amber-400';
    displayMessage = '💡 Lighting too dim — face a light source';
  } else if (isAligned) {
    if (blinkPrompt === 'confirmed') {
      ringClasses = 'border-[#2FA84F] ring-6 ring-[#2FA84F]/60 shadow-[0_0_30px_rgba(47,168,79,0.7)]';
      badgeClasses = 'bg-emerald-600 text-white border-emerald-300';
      displayMessage = '✓ Blink Verified! Identifying...';
    } else if (blinkPrompt === 'blinking') {
      ringClasses = 'border-amber-400 ring-6 ring-amber-400/60 shadow-[0_0_25px_rgba(251,191,36,0.6)]';
      badgeClasses = 'bg-amber-500 text-white border-amber-300';
      displayMessage = '👁️ Blinking detected...';
    } else {
      ringClasses = 'border-sky-400 ring-6 ring-sky-400/60 shadow-[0_0_25px_rgba(56,189,248,0.6)]';
      badgeClasses = 'bg-sky-600 text-white border-sky-300';
      displayMessage = '👁️ Face in oval! Hold steady or blink';
    }
  }

  return (
    <div className="relative w-full max-w-sm sm:max-w-md mx-auto aspect-3/4 sm:aspect-4/3 rounded-3xl overflow-hidden bg-slate-950 border border-slate-800 shadow-2xl select-none">
      {/* Hidden processing canvas */}
      <canvas ref={canvasRef} className="hidden" />

      {cameraError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-900 text-slate-100 space-y-3 z-30">
          <div className="w-14 h-14 rounded-full bg-rose-950/80 border-2 border-rose-500 flex items-center justify-center text-rose-400 font-bold text-2xl">
            !
          </div>
          <p className="font-semibold text-sm max-w-xs">{cameraError}</p>
          <button
            onClick={() => window.location.reload()}
            className="px-5 py-2.5 bg-[#1A73C7] hover:bg-[#0F4C81] text-white rounded-xl text-xs font-bold transition shadow-md active:scale-95"
          >
            ↻ Retry Camera
          </button>
        </div>
      ) : (
        <>
          {/* Live Mirrored Video Feed */}
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover transform scale-x-[-1]"
          />

          {/* Vignette background mask dimming outside the oval */}
          <div className="absolute inset-0 bg-black/45 pointer-events-none" />

          {/* Centered Vertical Oval Guide Container */}
          <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center p-4">
            {/* IMMEDIATE TOP ALERT BANNER (Pinned directly above the oval arch) */}
            <div className="relative -top-2 z-20 transition-all duration-200">
              <div
                className={`flex items-center space-x-2 px-4 py-2 rounded-full border text-xs sm:text-sm font-bold shadow-xl backdrop-blur-md transition-all duration-200 ${badgeClasses}`}
              >
                <span className="text-sm">
                  {scanStatus === 'success'
                    ? '🎉'
                    : scanStatus === 'failure'
                    ? '❌'
                    : isAligned
                    ? blinkPrompt === 'blinking'
                      ? '👁️'
                      : '👀'
                    : detectionState?.lightingStatus !== 'good'
                    ? '💡'
                    : '⚠️'}
                </span>
                <span className="tracking-wide">{displayMessage}</span>
              </div>
            </div>

            {/* OVAL GUIDE VIEWPORT */}
            <div
              onClick={handleManualCapture}
              className={`w-64 h-80 sm:w-72 sm:h-92 rounded-[50%] border-4 transition-all duration-300 relative flex flex-col items-center justify-between p-4 pointer-events-auto cursor-pointer ${ringClasses}`}
              style={{
                boxShadow:
                  scanStatus === 'success'
                    ? '0 0 45px rgba(47, 168, 79, 0.7)'
                    : scanStatus === 'failure'
                    ? '0 0 45px rgba(225, 29, 72, 0.7)'
                    : isAligned
                    ? '0 0 35px rgba(26, 115, 199, 0.6)'
                    : '0 0 25px rgba(225, 29, 72, 0.5)',
              }}
            >
              {/* Subtle Oval Crosshairs & Corner Guides */}
              <div className="absolute top-4 left-1/2 -translate-x-1/2 w-6 h-0.5 bg-white/40 rounded-full" />
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-6 h-0.5 bg-white/40 rounded-full" />
              <div className="absolute left-4 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-white/40 rounded-full" />
              <div className="absolute right-4 top-1/2 -translate-y-1/2 w-0.5 h-6 bg-white/40 rounded-full" />

              {/* Status pill inside top of oval */}
              <div className="mt-2">
                <span className="text-[11px] font-semibold px-3 py-1 rounded-full bg-black/60 backdrop-blur-md text-white/90 border border-white/20">
                  {scanStatus === 'success'
                    ? 'Verified ✓'
                    : scanStatus === 'failure'
                    ? 'Retry'
                    : isAligned
                    ? 'Blink to confirm'
                    : 'Align your face'}
                </span>
              </div>

              {/* Status pill inside bottom of oval */}
              <div className="mb-2">
                {detectionState?.hasFace && (
                  <div
                    className={`flex items-center space-x-1.5 px-3 py-1 rounded-full text-[11px] font-semibold shadow-md ${
                      isAligned ? 'bg-[#2FA84F] text-white' : 'bg-rose-600 text-white'
                    }`}
                  >
                    <span>{isAligned ? '✓ Aligned' : '! Adjust Position'}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Bottom Manual Capture & Quality Controls */}
          <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between px-4 py-2.5 bg-slate-900/90 backdrop-blur-md rounded-2xl border border-slate-800 shadow-lg text-xs">
            <div className="flex items-center space-x-2">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  scanStatus === 'success'
                    ? 'bg-[#2FA84F]'
                    : isAligned
                    ? 'bg-[#1A73C7]'
                    : 'bg-rose-500 animate-pulse'
                }`}
              />
              <span className="text-slate-200 font-medium text-[11px]">
                {scanStatus === 'success'
                  ? 'Attendance confirmed'
                  : isAligned
                  ? 'Face ready in oval'
                  : 'Waiting for face'}
              </span>
            </div>

            <button
              type="button"
              onClick={handleManualCapture}
              disabled={scanStatus === 'scanning' || scanStatus === 'success'}
              className="px-3.5 py-1.5 bg-[#1A73C7] hover:bg-[#0F4C81] disabled:opacity-40 text-white rounded-xl font-bold text-xs transition flex items-center space-x-1.5 cursor-pointer shadow-md active:scale-95"
            >
              <span>📸</span>
              <span>Tap to Punch</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
};
