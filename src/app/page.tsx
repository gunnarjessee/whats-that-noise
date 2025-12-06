
'use client';
import { useState, useRef } from 'react';
import { analyzeEngineFrequency, type EngineDiagnosisResult } from '@/lib/analyzeEngine';

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [result, setResult] = useState<EngineDiagnosisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      setFile(selectedFile);
      setResult(null);
      setError(null);
    }
  };

  const extractAudioFromVideo = async (file: File): Promise<AudioBuffer> => {
    return new Promise((resolve, reject) => {
      // For video files, use media element approach which is more reliable
      if (file.type.startsWith('video/')) {
        const video = document.createElement('video');
        video.preload = 'auto';
        video.muted = true; // Mute to avoid feedback
        video.playsInline = true;
        video.crossOrigin = 'anonymous';
        video.style.display = 'none'; // Hide but don't remove from DOM
        document.body.appendChild(video); // Add to DOM (required for some browsers)
        
        const objectUrl = URL.createObjectURL(file);
        video.src = objectUrl;
        
        let timeoutId: NodeJS.Timeout;
        let hasResolved = false;
        let isProcessing = false;
        
        const cleanup = () => {
          if (video.parentNode) {
            video.parentNode.removeChild(video);
          }
          URL.revokeObjectURL(objectUrl);
          if (timeoutId) clearTimeout(timeoutId);
        };
        
        const processAudio = async () => {
          if (isProcessing || hasResolved) return;
          isProcessing = true;
          
          try {
            // Wait for video metadata to be loaded
            if (video.readyState < 2) {
              await new Promise<void>((resolveWait) => {
                const checkReady = () => {
                  if (video.readyState >= 2) {
                    video.removeEventListener('loadedmetadata', checkReady);
                    resolveWait();
                  }
                };
                video.addEventListener('loadedmetadata', checkReady);
                // Fallback timeout
                setTimeout(() => {
                  video.removeEventListener('loadedmetadata', checkReady);
                  resolveWait();
                }, 5000);
              });
            }
            
            // Use the video's actual duration, but limit to reasonable length for processing
            const duration = video.duration;
            if (!duration || isNaN(duration) || duration === 0) {
              if (!hasResolved) {
                hasResolved = true;
                cleanup();
                reject(new Error('Could not determine video duration. The file may be corrupted.'));
              }
              return;
            }
            
            const maxDuration = 60; // Allow up to 60 seconds for processing
            const processDuration = Math.min(duration, maxDuration);
            
            // Use standard sample rate
            const sampleRate = 44100;
            const numberOfChannels = 1; // mono
            
            const offlineContext = new OfflineAudioContext(
              numberOfChannels,
              processDuration * sampleRate,
              sampleRate
            );
            
            const source = offlineContext.createMediaElementSource(video);
            source.connect(offlineContext.destination);
            
            // Set timeout to prevent hanging
            timeoutId = setTimeout(() => {
              if (!hasResolved) {
                hasResolved = true;
                cleanup();
                reject(new Error('Audio extraction timed out. The video may be too long or corrupted.'));
              }
            }, 120000); // 120 second timeout for longer videos
            
            // Wait for video to be ready to play
            if (video.readyState < 3) {
              await new Promise<void>((resolveWait) => {
                const onCanPlay = () => {
                  video.removeEventListener('canplay', onCanPlay);
                  resolveWait();
                };
                video.addEventListener('canplay', onCanPlay);
                // Fallback timeout
                setTimeout(() => {
                  video.removeEventListener('canplay', onCanPlay);
                  resolveWait();
                }, 5000);
              });
            }
            
            // Start playback and rendering
            video.currentTime = 0;
            try {
              await video.play();
            } catch (playError) {
              // Some browsers require user interaction, try anyway
              console.warn('Video play() failed, continuing anyway:', playError);
            }
            
            const audioBuffer = await offlineContext.startRendering();
            
            if (hasResolved) return; // Already resolved/rejected
            
            hasResolved = true;
            cleanup();
            
            // Validate the audio buffer
            if (!audioBuffer || audioBuffer.length === 0) {
              reject(new Error('Extracted audio buffer is empty. The video may not contain audio tracks.'));
              return;
            }
            
            // Check if audio has actual signal - use a more efficient method
            const channelData = audioBuffer.getChannelData(0);
            let maxSample = 0;
            for (let i = 0; i < Math.min(channelData.length, 10000); i += 100) {
              const abs = Math.abs(channelData[i]);
              if (abs > maxSample) maxSample = abs;
            }
            
            if (maxSample < 0.001) {
              reject(new Error('Extracted audio appears to be silent. The video may not have audio tracks.'));
              return;
            }
            
            // If we processed less than the full duration, inform user but still use what we have
            if (duration > maxDuration) {
              console.warn(`Video is ${duration.toFixed(1)}s long. Processed first ${maxDuration}s.`);
            }
            
            resolve(audioBuffer);
          } catch (offlineError) {
            if (hasResolved) return;
            hasResolved = true;
            cleanup();
            console.error('OfflineAudioContext error:', offlineError);
            reject(new Error(`Failed to extract audio: ${offlineError instanceof Error ? offlineError.message : 'Unknown error'}`));
          }
        };
        
        // Use event listeners instead of direct assignment to prevent multiple calls
        video.addEventListener('loadedmetadata', processAudio, { once: true });
        
        // Also try processing if metadata is already loaded
        if (video.readyState >= 1) {
          setTimeout(processAudio, 100);
        }
        
        video.addEventListener('error', (e) => {
          if (hasResolved) return;
          hasResolved = true;
          cleanup();
          console.error('Video load error:', e, video.error);
          const errorMsg = video.error 
            ? `Failed to load video: ${video.error.message || 'Unknown error'}`
            : 'Failed to load video file. Please ensure it\'s a valid video format.';
          reject(new Error(errorMsg));
        }, { once: true });
        
      } else {
        // For audio files, use direct decoding
        const reader = new FileReader();
        reader.onload = async (e) => {
          try {
            const arrayBuffer = e.target?.result as ArrayBuffer;
            const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
            const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
            
            // Validate the audio buffer
            if (!audioBuffer || audioBuffer.length === 0) {
              reject(new Error('Audio buffer is empty. The file may not contain valid audio.'));
              return;
            }
            
            resolve(audioBuffer);
          } catch (err) {
            console.error('Audio decode error:', err);
            reject(new Error(`Failed to decode audio: ${err instanceof Error ? err.message : 'Unknown error'}`));
          }
        };
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsArrayBuffer(file);
      }
    });
  };

  const handleDiagnose = async () => {
    if (!file) {
      setError('Please select a video or audio file first.');
      return;
    }

    setIsProcessing(true);
    setError(null);
    setResult(null);

    try {
      // Extract audio from video/audio file
      const audioBuffer = await extractAudioFromVideo(file);
      
      // Log audio buffer info for debugging
      console.log('Audio buffer info:', {
        duration: audioBuffer.duration,
        sampleRate: audioBuffer.sampleRate,
        numberOfChannels: audioBuffer.numberOfChannels,
        length: audioBuffer.length,
      });
      
      // Analyze the audio
      const diagnosis = analyzeEngineFrequency(audioBuffer);
      setResult(diagnosis);
    } catch (err) {
      console.error('Diagnosis error:', err);
      setError(err instanceof Error ? err.message : 'An error occurred while processing the file.');
    } finally {
      setIsProcessing(false);
    }
  };

  const getSeverityColor = (severity: 'normal' | 'warning' | 'critical') => {
    switch (severity) {
      case 'critical':
        return 'border-red-500 bg-red-50 dark:bg-red-950/20';
      case 'warning':
        return 'border-yellow-500 bg-yellow-50 dark:bg-yellow-950/20';
      default:
        return 'border-green-500 bg-green-50 dark:bg-green-950/20';
    }
  };

  const getSpectrumColor = (magnitude: number) => {
    // Color zones like a sound-level meter: green -> yellow -> red
    if (magnitude < 0.3) return 'bg-green-500';
    if (magnitude < 0.6) return 'bg-yellow-500';
    if (magnitude < 0.8) return 'bg-orange-500';
    return 'bg-red-500';
  };

  return (
    <div className="w-full min-h-screen flex flex-col bg-white dark:bg-black text-zinc-900 dark:text-zinc-100">
      <main className="flex min-h-screen w-full max-w-4xl flex-col items-center justify-between py-32 px-16 bg-white dark:bg-black sm:items-start mx-auto">

        {/* Title and description here */}
        <div className="w-full flex sm:flex-row sm:items-center justify-between flex-col items-start">
          <div className="w-full">
            <h1 className="text-5xl font-bold text-zinc-900 dark:text-zinc-100">
              What's That Noise?
            </h1>
          </div>
          <div className="sm:w-px sm:h-48 bg-gray-300 sm:mx-4 w-94 h-px my-4 w-full sm:w-none"></div> 
          <div className="w-full">
            <p className="mt-4 ml-8 text-2xl text-zinc-700 dark:text-zinc-300">
              Created to help diagnose unwanted noises in vehicles.
            </p>
          </div>
        </div>

        {/* upload and diagnose content here */}
        <div className="w-full flex flex-col items-center mt-16">
          <div className="w-full border-2 border-dashed border-zinc-300 dark:border-zinc-700 rounded-lg p-8 flex flex-col items-center justify-center hover:border-blue-400 transition-colors">
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*,audio/*"
              onChange={handleFileSelect}
              className="hidden"
            />
            {file ? (
              <div className="text-center">
                <p className="text-zinc-700 dark:text-zinc-300 font-medium">
                  {file.name}
                </p>
                <p className="text-zinc-500 dark:text-zinc-400 text-sm mt-2">
                  {(file.size / 1024 / 1024).toFixed(2)} MB
                </p>
                <button
                  onClick={() => {
                    setFile(null);
                    setResult(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="mt-4 text-sm text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Choose different file
                </button>
              </div>
            ) : (
              <div className="text-center">
                <p className="text-zinc-500 dark:text-zinc-400 mb-4">
                  Click to upload a 5-second video or audio file
                </p>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-sm text-blue-600 dark:text-blue-400 border border-blue-600 dark:border-blue-400 rounded hover:bg-blue-50 dark:hover:bg-blue-950/20 transition-colors"
                >
                  Select File
                </button>
              </div>
            )}
          </div>
          <button 
            className="mt-8 px-6 py-3 text-white rounded-lg bg-gradient-to-r from-blue-400 to-blue-700 hover:from-green-500 hover:to-blue-700 transition-colors duration-600 ease-in-out disabled:opacity-50 disabled:cursor-not-allowed"
            onClick={handleDiagnose}
            disabled={!file || isProcessing}
          >
            {isProcessing ? 'Processing...' : 'Diagnose Noise'}
          </button>
        </div>

        {/* Error display */}
        {error && (
          <div className="w-full mt-8 p-4 bg-red-50 dark:bg-red-950/20 border border-red-500 rounded-lg text-red-700 dark:text-red-400">
            {error}
          </div>
        )}

        {/* Results display */}
        {result && (
          <div className="w-full mt-16 space-y-8">
            {/* Summary sentence */}
            <div className="w-full p-6 bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800 rounded-lg">
              <p className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                {result.summary}
              </p>
            </div>

            {/* RPM Display */}
            <div className="w-full p-6 bg-zinc-100 dark:bg-zinc-900 rounded-lg">
              <div className="flex items-baseline gap-3">
                <span className="text-4xl font-bold text-zinc-900 dark:text-zinc-100">
                  {result.rpm}
                </span>
                <span className="text-xl text-zinc-600 dark:text-zinc-400">RPM</span>
                <span className="text-lg text-zinc-500 dark:text-zinc-500 ml-2">
                  → {result.rpmContext}
                </span>
              </div>
            </div>

            {/* Spectrum Visualization */}
            <div className="w-full">
              <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-4">
                Live Spectrum
              </h2>
              <div className="w-full h-64 bg-zinc-900 dark:bg-zinc-950 rounded-lg p-4 flex items-end gap-1 overflow-x-auto">
                {result.spectrum.slice(0, 500).map((point, idx) => (
                  <div
                    key={idx}
                    className={`flex-1 min-w-[2px] ${getSpectrumColor(point.normalizedMagnitude)} transition-all`}
                    style={{
                      height: `${Math.max(2, point.normalizedMagnitude * 100)}%`,
                    }}
                    title={`${point.frequency.toFixed(0)} Hz: ${(point.normalizedMagnitude * 100).toFixed(1)}%`}
                  />
                ))}
              </div>
              <div className="flex justify-between text-xs text-zinc-500 dark:text-zinc-400 mt-2">
                <span>0 Hz</span>
                <span>5 kHz</span>
                <span>10 kHz</span>
              </div>
            </div>

            {/* Findings */}
            <div className="w-full">
              <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-4">
                Diagnostic Findings
              </h2>
              <div className="space-y-4">
                {result.findings.map((finding, idx) => (
                  <div
                    key={idx}
                    className={`w-full p-6 border-2 rounded-lg ${getSeverityColor(finding.severity)}`}
                  >
                    <div className="flex items-start justify-between mb-3">
                      <h3 className="text-xl font-bold text-zinc-900 dark:text-zinc-100 flex-1">
                        {finding.title}
                      </h3>
                      <span className={`px-3 py-1 rounded-full text-sm font-semibold ${
                        finding.severity === 'critical' 
                          ? 'bg-red-500 text-white' 
                          : finding.severity === 'warning'
                          ? 'bg-yellow-500 text-white'
                          : 'bg-green-500 text-white'
                      }`}>
                        {finding.severity.toUpperCase()}
                      </span>
                    </div>
                    <p className="text-zinc-700 dark:text-zinc-300 mb-4">
                      {finding.description}
                    </p>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-zinc-600 dark:text-zinc-400">Confidence</span>
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {finding.confidence}%
                        </span>
                      </div>
                      <div className="w-full bg-zinc-200 dark:bg-zinc-800 rounded-full h-3 overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            finding.severity === 'critical'
                              ? 'bg-red-500'
                              : finding.severity === 'warning'
                              ? 'bg-yellow-500'
                              : 'bg-green-500'
                          }`}
                          style={{ width: `${finding.confidence}%` }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* disclaimer about data usage and information about the app */}
        <div className="w-full mt-16">
          <p className="text-zinc-500 dark:text-zinc-400 text-sm">
            Disclaimer: This application is for informational purposes only. All processing happens locally in your browser - no data is uploaded to any server. Please do not upload sensitive or personal information. 
          </p>
          <p className="text-zinc-500 dark:text-zinc-400 text-sm mt-2">
            Note that this is for engine noise only.
          </p>
        </div>
      </main>
      <footer>
        <div className="w-full py-4 px-8 bg-zinc-200 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 text-center text-sm">
          &copy; 2025 LBS. All rights reserved.
        </div>
      </footer>
    </div>
  );
}
