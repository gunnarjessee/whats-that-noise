
'use client';
import { useState, useRef, useEffect } from 'react';
import { analyzeEngineFrequency, type EngineDiagnosisResult } from '@/lib/analyzeEngine';

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [result, setResult] = useState<EngineDiagnosisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isIOS, setIsIOS] = useState(false);
  
  // Detect iOS on client side only to avoid hydration mismatch
  useEffect(() => {
    setIsIOS(
      /iPad|iPhone|iPod/.test(navigator.userAgent) || 
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    );
  }, []);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      // On iOS, validate that it's an audio file (since we removed accept restriction)
      if (isIOS) {
        const fileType = selectedFile.type.toLowerCase();
        const fileName = selectedFile.name.toLowerCase();
        const isAudioFile = fileType.startsWith('audio/') || 
                           fileName.endsWith('.mp3') || 
                           fileName.endsWith('.wav') || 
                           fileName.endsWith('.m4a') || 
                           fileName.endsWith('.aac');
        
        if (!isAudioFile) {
          setError('Please select an audio file (MP3, WAV, or M4A). Video files are not supported on iOS.');
          if (fileInputRef.current) fileInputRef.current.value = '';
          return;
        }
      }
      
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
        video.muted = false; // Don't mute - we need audio!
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
        
        const processAudio = () => {
          if (isProcessing || hasResolved) return;
          isProcessing = true;
          
          // Wait for video metadata to be loaded, then continue
          const waitForMetadata = () => {
            return new Promise<void>((resolveWait) => {
              if (video.readyState >= 2) {
                resolveWait();
                return;
              }
              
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
          };
          
          waitForMetadata().then(() => {
            try {
              processAudioContent();
            } catch (error) {
              if (!hasResolved) {
                hasResolved = true;
                cleanup();
                reject(error instanceof Error ? error : new Error('Unknown error'));
              }
            }
          });
        };
        
        const processAudioContent = () => {
          try {
            // Detect iOS
            const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || 
                          (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
            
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
            
            // Check if video has audio tracks
            if (video.audioTracks && video.audioTracks.length === 0) {
              cleanup();
              reject(new Error('Video does not appear to have audio tracks.'));
              return;
            }
            
            // On iOS, browser limitations prevent reliable audio extraction from video
            // iOS doesn't support captureStream() and ScriptProcessorNode is unreliable
            // Best solution: Ask user to convert video to audio first
            if (isIOS) {
              cleanup();
              reject(new Error(
                'iOS browsers have limitations that prevent direct audio extraction from video files. ' +
                'Please convert your video to an audio file (MP3, WAV, or M4A) first, then upload the audio file. ' +
                'You can use online converters or apps like "Video to MP3" to extract the audio.'
              ));
              return;
            }
            
            // Non-iOS: Use ScriptProcessorNode approach
            // Use AudioContext with ScriptProcessorNode to capture audio samples
            const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
            const sampleRate = audioContext.sampleRate; // Use actual sample rate
            
            // Create media element source from video
            let source: MediaElementAudioSourceNode;
            try {
              source = audioContext.createMediaElementSource(video);
            } catch (sourceError) {
              cleanup();
              audioContext.close();
              reject(new Error(`Failed to create audio source from video: ${sourceError instanceof Error ? sourceError.message : 'Unknown error'}`));
              return;
            }
            
            // Create a ScriptProcessorNode to capture audio samples
            const bufferSize = 4096;
            let processor: ScriptProcessorNode;
            try {
              processor = audioContext.createScriptProcessor(bufferSize, 1, 1);
            } catch (processorError) {
              cleanup();
              audioContext.close();
              reject(new Error(`Failed to create audio processor: ${processorError instanceof Error ? processorError.message : 'Unknown error'}`));
              return;
            }
            
            const audioSamples: Float32Array[] = [];
            let totalSamples = 0;
            const maxSamples = Math.floor(processDuration * sampleRate);
            let lastProcessTime = Date.now();
            let samplesReceived = 0;
            let processorConnected = false;
            let playbackStarted = false;
            let playbackError: Error | null = null;
            
            processor.onaudioprocess = (event) => {
              samplesReceived++;
              lastProcessTime = Date.now();
              
              if (samplesReceived === 1) {
                console.log('First audio sample received!', {
                  inputBufferLength: event.inputBuffer.length,
                  numberOfChannels: event.inputBuffer.numberOfChannels,
                  sampleRate: event.inputBuffer.sampleRate,
                });
              }
              
              if (totalSamples >= maxSamples || hasResolved) {
                processor.disconnect();
                return;
              }
              
              const inputData = event.inputBuffer.getChannelData(0);
              
              // Check if we're getting actual audio data (not silence)
              let hasSignal = false;
              let maxSampleInBuffer = 0;
              for (let i = 0; i < Math.min(inputData.length, 100); i++) {
                const abs = Math.abs(inputData[i]);
                if (abs > maxSampleInBuffer) maxSampleInBuffer = abs;
                if (abs > 0.0001) {
                  hasSignal = true;
                }
              }
              
              if (samplesReceived === 1) {
                console.log('First buffer analysis:', {
                  hasSignal,
                  maxSampleInBuffer,
                  bufferLength: inputData.length,
                });
              }
              
              const samplesToTake = Math.min(inputData.length, maxSamples - totalSamples);
              
              if (samplesToTake > 0) {
                const samples = new Float32Array(samplesToTake);
                samples.set(inputData.subarray(0, samplesToTake));
                audioSamples.push(samples);
                totalSamples += samplesToTake;
              }
              
              // Check if we've captured enough
              if (totalSamples >= maxSamples || video.ended) {
                processor.disconnect();
                source.disconnect();
                
                if (!hasResolved) {
                  hasResolved = true;
                  
                  // Combine all samples into a single AudioBuffer
                  const combinedLength = Math.min(totalSamples, maxSamples);
                  const audioBuffer = audioContext.createBuffer(1, combinedLength, sampleRate);
                  const channelData = audioBuffer.getChannelData(0);
                  
                  let offset = 0;
                  for (const samples of audioSamples) {
                    const copyLength = Math.min(samples.length, combinedLength - offset);
                    if (copyLength > 0) {
                      channelData.set(samples.subarray(0, copyLength), offset);
                      offset += copyLength;
                    }
                    if (offset >= combinedLength) break;
                  }
                  
                  video.pause();
                  cleanup();
                  audioContext.close();
                  
                  // Validate the audio buffer
                  if (!audioBuffer || audioBuffer.length === 0) {
                    reject(new Error('Extracted audio buffer is empty. The video may not contain audio tracks.'));
                    return;
                  }
                  
                  // Check if audio has actual signal
                  let maxSample = 0;
                  for (let i = 0; i < Math.min(channelData.length, 10000); i += 100) {
                    const abs = Math.abs(channelData[i]);
                    if (abs > maxSample) maxSample = abs;
                  }
                  
                  if (maxSample < 0.001) {
                    reject(new Error('Extracted audio appears to be silent. The video may not have audio tracks.'));
                    return;
                  }
                  
                  resolve(audioBuffer);
                }
              }
            };
            
            // Connect the audio graph (skip on iOS, use MediaRecorder instead)
            if (!isIOS) {
              try {
                source.connect(processor);
                processor.connect(audioContext.destination);
                processorConnected = true;
                console.log('Audio graph connected successfully');
              } catch (connectError) {
                cleanup();
                audioContext.close();
                reject(new Error(`Failed to connect audio graph: ${connectError instanceof Error ? connectError.message : 'Unknown error'}`));
                return;
              }
            } else {
              // On iOS, don't use ScriptProcessorNode - go straight to MediaRecorder
              console.log('Skipping ScriptProcessorNode on iOS, will use MediaRecorder');
              processorConnected = false; // Mark as not connected since we're not using it
            }
            
            // Set timeout based on video duration (with buffer)
            const timeoutDuration = Math.max(processDuration * 3000, 10000); // At least 3x video duration, min 10 seconds
            timeoutId = setTimeout(() => {
              if (!hasResolved) {
                hasResolved = true;
                processor.disconnect();
                source.disconnect();
                video.pause();
                cleanup();
                audioContext.close();
                
                // If no samples received, try a fallback method
                // On iOS, ScriptProcessorNode often doesn't work, so try MediaRecorder first
                if (samplesReceived === 0 || isIOS) {
                  console.log('No samples received or iOS detected, trying fallback method...');
                  
                  // Fallback: Try using the video's audio track directly via MediaRecorder
                  try {
                    // For iOS, try using MediaRecorder with the video element's stream
                    const stream = (video as any).captureStream ? (video as any).captureStream() : 
                                  ((video as any).mozCaptureStream ? (video as any).mozCaptureStream() : null);
                    
                    if (stream && stream.getAudioTracks().length > 0) {
                      console.log('Using MediaRecorder fallback method');
                      const fallbackRecorder = new MediaRecorder(stream);
                      const fallbackChunks: Blob[] = [];
                      
                      fallbackRecorder.ondataavailable = (e) => {
                        if (e.data.size > 0) fallbackChunks.push(e.data);
                      };
                      
                      fallbackRecorder.onstop = () => {
                        try {
                          const blob = new Blob(fallbackChunks, { type: 'audio/webm' });
                          blob.arrayBuffer().then((arrayBuffer) => {
                            return audioContext.decodeAudioData(arrayBuffer);
                          }).then((audioBuffer) => {
                            if (!hasResolved) {
                              hasResolved = true;
                              cleanup();
                              audioContext.close();
                              resolve(audioBuffer);
                            }
                          }).catch((err) => {
                            if (!hasResolved) {
                              hasResolved = true;
                              cleanup();
                              audioContext.close();
                              reject(new Error(`Fallback method also failed: ${err instanceof Error ? err.message : 'Unknown error'}`));
                            }
                          });
                        } catch (err) {
                          if (!hasResolved) {
                            hasResolved = true;
                            cleanup();
                            audioContext.close();
                            reject(new Error(`Fallback method also failed: ${err instanceof Error ? err.message : 'Unknown error'}`));
                          }
                        }
                      };
                      
                      video.currentTime = 0;
                      fallbackRecorder.start();
                      const fallbackPlayPromise = video.play();
                      if (fallbackPlayPromise !== undefined) {
                        fallbackPlayPromise.catch((err) => {
                          console.warn('Fallback video play failed:', err);
                        });
                      }
                      
                      setTimeout(() => {
                        if (fallbackRecorder.state !== 'inactive') {
                          fallbackRecorder.stop();
                          video.pause();
                        }
                      }, processDuration * 1000 + 1000);
                      
                      return; // Don't reject yet, wait for fallback
                    }
                  } catch (fallbackError) {
                    console.error('Fallback method failed:', fallbackError);
                  }
                  
                  // If fallback also fails, reject with detailed error
                  const errorMsg = `Audio extraction failed: No audio samples received after ${(timeoutDuration / 1000).toFixed(1)}s. ` +
                    `Video playback: ${playbackStarted ? 'started' : 'failed'}, ` +
                    `Audio graph: ${processorConnected ? 'connected' : 'failed'}, ` +
                    `Video readyState: ${video.readyState}, ` +
                    `Video duration: ${video.duration}s. ` +
                    `The video may not have audio tracks or the browser may require user interaction to play audio.`;
                  reject(new Error(errorMsg));
                } else {
                  const errorMsg = `Audio extraction timed out after ${(timeoutDuration / 1000).toFixed(1)}s. Captured ${totalSamples} samples (expected ${maxSamples}).`;
                  reject(new Error(errorMsg));
                }
              }
            }, timeoutDuration);
            
            // Wait for video to be ready to play, then start playback
            const waitForCanPlayAndStart = () => {
              return new Promise<void>((resolveWait) => {
                if (video.readyState >= 3) {
                  resolveWait();
                  return;
                }
                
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
            };
            
            waitForCanPlayAndStart().then(() => {
              // Ensure AudioContext is running (some browsers suspend it)
              if (audioContext.state === 'suspended') {
                audioContext.resume()
                  .then(() => {
                    console.log('AudioContext resumed from suspended state');
                  })
                  .catch((resumeError) => {
                    console.warn('Failed to resume AudioContext:', resumeError);
                  });
              }
              
              // Start playback
              video.currentTime = 0;
              
              // Start video playback without await
              const playPromise = video.play();
              if (playPromise !== undefined) {
                playPromise
                  .then(() => {
                    playbackStarted = true;
                    console.log('Video playback started successfully', {
                      videoState: video.readyState,
                      audioContextState: audioContext.state,
                      videoPaused: video.paused,
                      videoMuted: video.muted,
                      videoVolume: video.volume,
                      videoHasAudioTracks: video.audioTracks ? video.audioTracks.length : 'unknown',
                    });
                    
                    // Check if audio is actually playing
                    setTimeout(() => {
                      if (samplesReceived === 0) {
                        console.warn('No audio samples received 1 second after playback started', {
                          videoPaused: video.paused,
                          videoEnded: video.ended,
                          videoCurrentTime: video.currentTime,
                          audioContextState: audioContext.state,
                        });
                      }
                    }, 1000);
                  })
                  .catch((playError) => {
                    playbackError = playError instanceof Error ? playError : new Error(String(playError));
                    console.warn('Video play() failed:', playError, {
                      videoState: video.readyState,
                      audioContextState: audioContext.state,
                    });
                    
                    // Some browsers require user interaction - try to continue anyway
                    // The ScriptProcessorNode might still receive data
                    console.log('Continuing despite play() failure - ScriptProcessorNode may still work');
                  });
              } else {
                // If play() returns undefined (older browsers), assume it started
                playbackStarted = true;
                console.log('Video play() returned undefined (older browser)');
              }
            });
            
            // Monitor progress and stop when done
            const checkProgress = setInterval(() => {
              if (hasResolved) {
                clearInterval(checkProgress);
                return;
              }
              
              // Check if we're getting samples
              const timeSinceLastSample = Date.now() - lastProcessTime;
              if (samplesReceived === 0 && timeSinceLastSample > 2000) {
                if (playbackStarted) {
                  console.warn('No audio samples received after 2 seconds despite playback starting');
                } else {
                  console.warn('No audio samples received - playback may not have started');
                }
              }
              
              // Log progress every second
              if (samplesReceived > 0 && samplesReceived % 10 === 0) {
                console.log(`Audio extraction progress: ${samplesReceived} buffers, ${totalSamples}/${maxSamples} samples (${((totalSamples / maxSamples) * 100).toFixed(1)}%)`);
              }
              
              // Stop if video ended or reached duration
              if (video.ended || video.currentTime >= processDuration) {
                clearInterval(checkProgress);
                if (totalSamples >= maxSamples || video.ended) {
                  // Trigger completion
                  processor.disconnect();
                  source.disconnect();
                  video.pause();
                }
              }
            }, 100);
            
            video.onended = () => {
              clearInterval(checkProgress);
              processor.disconnect();
              source.disconnect();
            };
            
          } catch (mediaError) {
            if (hasResolved) return;
            hasResolved = true;
            cleanup();
            if (audioContext) audioContext.close();
            console.error('Media extraction error:', mediaError);
            reject(new Error(`Failed to extract audio: ${mediaError instanceof Error ? mediaError.message : 'Unknown error'}`));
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
              accept={isIOS ? "" : "video/*,audio/*"}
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
                  {isIOS 
                    ? 'Click to upload an audio file (MP3, WAV, or M4A)'
                    : 'Click to upload a 5-second video or audio file'}
                </p>
                {isIOS && (
                  <p className="text-zinc-400 dark:text-zinc-500 text-xs mb-3">
                    In the file picker, you can navigate to different locations like Downloads, Chrome, or Files
                  </p>
                )}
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
