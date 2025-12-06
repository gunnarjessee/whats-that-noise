
// Using Web Audio API's built-in FFT instead of fft.js for better browser compatibility

export interface SpectrumDataPoint {
  frequency: number;
  magnitude: number;
  normalizedMagnitude: number; // 0-1 for visualization
}

export interface DiagnosticFinding {
  title: string;
  description: string;
  confidence: number; // 0-100
  severity: 'normal' | 'warning' | 'critical';
}

export interface EngineDiagnosisResult {
  summary: string;
  rpm: number;
  rpmContext: string;
  spectrum: SpectrumDataPoint[];
  findings: DiagnosticFinding[];
}

export function analyzeEngineFrequency(audioBuffer: AudioBuffer): EngineDiagnosisResult {
  // Validate audio buffer
  if (!audioBuffer || audioBuffer.length === 0) {
    throw new Error('Audio buffer is empty or invalid');
  }
  
  // Handle mono or stereo - mix down to mono if stereo
  let channelData: Float32Array;
  if (audioBuffer.numberOfChannels === 1) {
    channelData = audioBuffer.getChannelData(0);
  } else {
    // Mix down stereo to mono by averaging channels
    const leftChannel = audioBuffer.getChannelData(0);
    const rightChannel = audioBuffer.getChannelData(1);
    channelData = new Float32Array(leftChannel.length);
    for (let i = 0; i < leftChannel.length; i++) {
      channelData[i] = (leftChannel[i] + rightChannel[i]) / 2;
    }
  }
  const sampleRate = audioBuffer.sampleRate;
  
  // Validate channel data
  if (!channelData || channelData.length === 0) {
    throw new Error('Channel data is empty');
  }
  
  // Check if audio has actual signal (not just silence)
  // Use a loop instead of spreading to avoid stack overflow with large arrays
  let maxSample = 0;
  const checkLength = Math.min(channelData.length, 100000); // Check first 100k samples
  for (let i = 0; i < checkLength; i++) {
    const abs = Math.abs(channelData[i]);
    if (abs > maxSample) maxSample = abs;
  }
  if (maxSample < 0.001) {
    throw new Error('Audio appears to be silent or has no detectable signal');
  }

  // Find the best segment to analyze (where engine is running steadily)
  // Look for a 3-5 second segment with consistent signal strength
  const targetSegmentDuration = Math.min(5, audioBuffer.duration); // 5 seconds or full duration if shorter
  const segmentLength = Math.floor(targetSegmentDuration * sampleRate);
  const analysisWindowSize = Math.floor(0.5 * sampleRate); // 0.5 second windows for scanning
  const stepSize = Math.floor(0.25 * sampleRate); // Step by 0.25 seconds
  
  let bestSegmentStart = 0;
  let bestSegmentScore = 0;
  
  // Scan through the audio to find the best segment
  for (let startIdx = 0; startIdx <= channelData.length - segmentLength; startIdx += stepSize) {
    // Calculate signal characteristics for this segment
    let segmentEnergy = 0;
    let segmentVariance = 0;
    const segmentSamples: number[] = [];
    
    // Sample the segment to calculate statistics
    const sampleStep = Math.max(1, Math.floor(segmentLength / 1000)); // Sample ~1000 points
    for (let i = startIdx; i < startIdx + segmentLength; i += sampleStep) {
      if (i >= channelData.length) break;
      const sample = Math.abs(channelData[i]);
      segmentSamples.push(sample);
      segmentEnergy += sample;
    }
    
    if (segmentSamples.length === 0) continue;
    
    const avgEnergy = segmentEnergy / segmentSamples.length;
    
    // Calculate variance (lower variance = more steady)
    let variance = 0;
    for (const sample of segmentSamples) {
      variance += Math.pow(sample - avgEnergy, 2);
    }
    variance = variance / segmentSamples.length;
    
    // Score: prefer segments with good energy and low variance (steady operation)
    // Also prefer segments that aren't at the very beginning (skip engine startup)
    const timeFromStart = startIdx / sampleRate;
    const startupPenalty = timeFromStart < 2 ? (2 - timeFromStart) * 0.3 : 0; // Penalize first 2 seconds
    const score = avgEnergy * (1 / (1 + variance * 10)) - startupPenalty;
    
    if (score > bestSegmentScore) {
      bestSegmentScore = score;
      bestSegmentStart = startIdx;
    }
  }
  
  // Use the best segment for analysis
  const bestSegmentEnd = Math.min(bestSegmentStart + segmentLength, channelData.length);
  const bestSegmentData = channelData.slice(bestSegmentStart, bestSegmentEnd);
  
  console.log('Best segment found:', {
    startTime: (bestSegmentStart / sampleRate).toFixed(2),
    endTime: (bestSegmentEnd / sampleRate).toFixed(2),
    duration: ((bestSegmentEnd - bestSegmentStart) / sampleRate).toFixed(2),
    score: bestSegmentScore.toFixed(4),
  });
  
  // Use the best segment data for analysis (replace channelData with the best segment)
  const originalChannelData = channelData;
  channelData = bestSegmentData;

  // Use a simple DFT (Discrete Fourier Transform) for reliable frequency analysis
  // This avoids the NaN issues with fft.js and is more predictable
  const fftSize = 8192;
  
  // Process multiple windows across the best segment
  const numWindows = Math.floor(channelData.length / (fftSize / 2)); // 50% overlap
  const windowSize = Math.max(1, Math.min(10, numWindows)); // Analyze at least 1 window, up to 10 windows
  
  // Aggregate magnitudes across windows
  const aggregatedMagnitudes = new Array(fftSize / 2).fill(0);
  
  // Simple DFT implementation for each window
  for (let w = 0; w < windowSize; w++) {
    const windowStart = Math.floor(w * (fftSize / 2));
    const windowEnd = Math.min(windowStart + fftSize, channelData.length);
    const windowLength = windowEnd - windowStart;
    
    if (windowLength < 2) break;
    
    // Apply Hann window
    const windowedData: number[] = [];
    for (let i = 0; i < windowLength; i++) {
      const windowValue = windowLength > 1 
        ? 0.5 * (1 - Math.cos(2 * Math.PI * i / (windowLength - 1)))
        : 1;
      windowedData[i] = channelData[windowStart + i] * windowValue;
    }
    
    // Zero-pad to fftSize
    while (windowedData.length < fftSize) {
      windowedData.push(0);
    }
    
    // Compute DFT for each frequency bin
    for (let k = 0; k < fftSize / 2; k++) {
      let real = 0;
      let imag = 0;
      
      for (let n = 0; n < fftSize; n++) {
        const angle = -2 * Math.PI * k * n / fftSize;
        real += windowedData[n] * Math.cos(angle);
        imag += windowedData[n] * Math.sin(angle);
      }
      
      const magnitude = Math.sqrt(real * real + imag * imag);
      if (isFinite(magnitude) && !isNaN(magnitude)) {
        aggregatedMagnitudes[k] += magnitude;
      }
    }
  }
  
  // Average the magnitudes
  if (windowSize > 0) {
    aggregatedMagnitudes.forEach((mag, i) => {
      aggregatedMagnitudes[i] = mag / windowSize;
    });
  } else {
    console.warn('Warning: windowSize is 0, no windows processed');
  }
  
  // Verify we have some signal
  let totalEnergy = 0;
  for (let i = 0; i < aggregatedMagnitudes.length; i++) {
    totalEnergy += aggregatedMagnitudes[i];
  }
  if (totalEnergy < 0.0001) {
    console.warn('Warning: Total energy in spectrum is very low, audio may be silent or processing issue');
  }

  // Helper to get Hz of a bin
  const binToHz = (bin: number) => bin * sampleRate / fftSize;
  
  // Helper to get bin for a frequency
  const hzToBin = (hz: number) => Math.round(hz * fftSize / sampleRate);

  // Find fundamental frequency for RPM estimation
  // Engine RPM typically ranges from ~600 RPM (10 Hz) to ~6000 RPM (100 Hz) for the fundamental
  // But we should look for the strongest peak in the low frequency range
  
  // First, find the overall maximum to understand signal strength
  let overallMaxMag = 0;
  let overallMaxBin = 0;
  for (let i = 1; i < aggregatedMagnitudes.length; i++) {
    if (aggregatedMagnitudes[i] > overallMaxMag) {
      overallMaxMag = aggregatedMagnitudes[i];
      overallMaxBin = i;
    }
  }
  
  // Find fundamental frequency for RPM estimation
  // The issue: harmonics are often stronger than the fundamental
  // Solution: Find the LOWEST frequency that has strong harmonics
  // A true fundamental will be the lowest frequency with harmonics at 2x, 3x, etc.
  
  // Look in the range 5-50 Hz for the fundamental (300-3000 RPM)
  // For most engines, idle is 600-1200 RPM (10-20 Hz), running is 1500-3000 RPM (25-50 Hz)
  const minFreqHz = 5;   // ~300 RPM minimum
  const maxFreqHz = 50;   // ~3000 RPM maximum for fundamental (higher = likely harmonic)
  const minBin = Math.max(1, Math.floor(minFreqHz * fftSize / sampleRate));
  const maxBin = Math.min(aggregatedMagnitudes.length - 1, Math.floor(maxFreqHz * fftSize / sampleRate));
  
  // Find candidates: frequencies that have harmonics
  // We'll score them, but strongly prefer LOWER frequencies
  interface Candidate {
    bin: number;
    freq: number;
    mag: number;
    harmonicCount: number;
    harmonicStrength: number;
    score: number;
  }
  
  const candidates: Candidate[] = [];
  
  // Check each frequency in the fundamental range
  for (let i = minBin; i <= maxBin; i++) {
    const candidateFreq = binToHz(i);
    const candidateMag = aggregatedMagnitudes[i];
    
    // Skip very weak signals
    if (candidateMag < overallMaxMag * 0.05) continue;
    
    // Check for harmonics at 2x, 3x, 4x, 5x, 6x
    let harmonicCount = 0;
    let harmonicStrength = 0;
    let hasStrongHarmonics = false;
    
    for (let harmonic = 2; harmonic <= 6; harmonic++) {
      const harmonicFreq = candidateFreq * harmonic;
      if (harmonicFreq > 500) break; // Don't check beyond 500 Hz
      
      const harmonicBin = hzToBin(harmonicFreq);
      if (harmonicBin < aggregatedMagnitudes.length) {
        const harmonicMag = aggregatedMagnitudes[harmonicBin];
        // Harmonic should be significant
        if (harmonicMag > candidateMag * 0.2) {
          harmonicStrength += harmonicMag;
          harmonicCount++;
          // If harmonic is stronger than candidate, candidate might be a subharmonic
          if (harmonicMag > candidateMag * 1.5) {
            hasStrongHarmonics = true;
          }
        }
      }
    }
    
    // Only consider candidates that have at least 2 harmonics
    // This helps filter out noise
    if (harmonicCount >= 2) {
      // Score: favor lower frequencies heavily, and candidates with strong harmonics
      // Lower frequency gets massive bonus (divide by freq^2)
      const frequencyBonus = 1000 / (candidateFreq * candidateFreq);
      const harmonicBonus = harmonicStrength * 0.3;
      const countBonus = harmonicCount * 10;
      
      const score = candidateMag * 0.1 + frequencyBonus + harmonicBonus + countBonus;
      
      candidates.push({
        bin: i,
        freq: candidateFreq,
        mag: candidateMag,
        harmonicCount,
        harmonicStrength,
        score
      });
    }
  }
  
  // Sort by score (highest first), but if scores are close, prefer lower frequency
  candidates.sort((a, b) => {
    const scoreDiff = b.score - a.score;
    // If scores are within 20%, prefer lower frequency
    if (Math.abs(scoreDiff) < b.score * 0.2) {
      return a.freq - b.freq; // Lower frequency wins
    }
    return scoreDiff;
  });
  
  // Take the best candidate, but check if it's actually a harmonic of a lower frequency
  let fundamentalBin = 0;
  let fundamentalHz = 0;
  
  if (candidates.length > 0) {
    let bestCandidate = candidates[0];
    
    // Check if the best candidate is a multiple of a lower candidate
    // If so, prefer the lower one (it's the true fundamental)
    for (let i = 1; i < candidates.length; i++) {
      const lowerCandidate = candidates[i];
      
      // Check if bestCandidate is a multiple of lowerCandidate (2x, 3x, 4x, etc.)
      for (let multiplier = 2; multiplier <= 6; multiplier++) {
        const expectedFreq = lowerCandidate.freq * multiplier;
        const freqDiff = Math.abs(bestCandidate.freq - expectedFreq);
        const tolerance = bestCandidate.freq * 0.05; // 5% tolerance
        
        if (freqDiff < tolerance) {
          // bestCandidate is a harmonic of lowerCandidate
          // Prefer the lower one if it has decent magnitude
          if (lowerCandidate.mag > bestCandidate.mag * 0.3) {
            bestCandidate = lowerCandidate;
            console.log(`Preferring lower frequency ${lowerCandidate.freq}Hz over harmonic ${bestCandidate.freq}Hz`);
            break;
          }
        }
      }
    }
    
    fundamentalBin = bestCandidate.bin;
    fundamentalHz = bestCandidate.freq;
    
    // Additional validation: if the best candidate has harmonics that are much stronger,
    // check if those harmonics might be the actual fundamental
    for (let harmonic = 2; harmonic <= 4; harmonic++) {
      const harmonicFreq = bestCandidate.freq * harmonic;
      const harmonicBin = hzToBin(harmonicFreq);
      if (harmonicBin < aggregatedMagnitudes.length) {
        const harmonicMag = aggregatedMagnitudes[harmonicBin];
        // If harmonic is 3x+ stronger, it might be the real fundamental
        if (harmonicMag > bestCandidate.mag * 3) {
          // Check if this harmonic has its own harmonics
          let subHarmonicCount = 0;
          for (let subHarm = 2; subHarm <= 3; subHarm++) {
            const subHarmFreq = harmonicFreq * subHarm;
            const subHarmBin = hzToBin(subHarmFreq);
            if (subHarmBin < aggregatedMagnitudes.length) {
              if (aggregatedMagnitudes[subHarmBin] > harmonicMag * 0.2) {
                subHarmonicCount++;
              }
            }
          }
          // If the harmonic has its own harmonics, it's likely the fundamental
          if (subHarmonicCount >= 1) {
            // But only if it's in our acceptable range
            if (harmonicFreq >= 5 && harmonicFreq <= 50) {
              fundamentalBin = harmonicBin;
              fundamentalHz = harmonicFreq;
              console.log(`Switched to harmonic as fundamental: ${harmonicFreq}Hz (was ${bestCandidate.freq}Hz)`);
            }
          }
        }
      }
    }
  }
  
  // Fallback: If no good candidate found, use the strongest peak in the range
  if (fundamentalBin === 0 || candidates.length === 0) {
    let maxMagFallback = 0;
    for (let i = minBin; i <= maxBin; i++) {
      if (aggregatedMagnitudes[i] > maxMagFallback) {
        maxMagFallback = aggregatedMagnitudes[i];
        fundamentalBin = i;
        fundamentalHz = binToHz(i);
      }
    }
    
    // If still nothing, check if overall max might be a harmonic
    if (maxMagFallback === 0 && overallMaxMag > 0) {
      const overallFreq = binToHz(overallMaxBin);
      // If overall max is high frequency, try dividing to find fundamental
      if (overallFreq > 50 && overallFreq <= 500) {
        for (let divisor = 2; divisor <= 6; divisor++) {
          const candidateFreq = overallFreq / divisor;
          if (candidateFreq >= 5 && candidateFreq <= 100) {
            const candidateBin = hzToBin(candidateFreq);
            if (candidateBin < aggregatedMagnitudes.length) {
              const candidateMag = aggregatedMagnitudes[candidateBin];
              if (candidateMag > overallMaxMag * 0.2) {
                fundamentalBin = candidateBin;
                fundamentalHz = candidateFreq;
                maxMagFallback = candidateMag;
                console.log(`Found fundamental by dividing harmonic: ${overallFreq}Hz / ${divisor} = ${candidateFreq}Hz`);
                break;
              }
            }
          }
        }
      }
    }
  }
  
  // Store maxMag for use in other parts of the code
  const maxMag = aggregatedMagnitudes[fundamentalBin] || 0;

  // Final validation: if the detected frequency is above 30 Hz, check if it might be a harmonic
  // Divide by 2, 3, 4, 5, 6 to see if a lower frequency exists with good magnitude
  if (fundamentalHz > 30) {
    let bestLowerFreq = fundamentalHz;
    let bestLowerMag = aggregatedMagnitudes[fundamentalBin];
    
    for (let divisor = 2; divisor <= 6; divisor++) {
      const candidateFreq = fundamentalHz / divisor;
      if (candidateFreq >= 5 && candidateFreq <= 30) {
        const candidateBin = hzToBin(candidateFreq);
        if (candidateBin < aggregatedMagnitudes.length) {
          const candidateMag = aggregatedMagnitudes[candidateBin];
          // If the lower frequency has decent magnitude (at least 30% of the higher one)
          // and has harmonics, prefer it
          if (candidateMag > bestLowerMag * 0.3) {
            // Check if it has harmonics
            let hasHarmonics = false;
            for (let h = 2; h <= 3; h++) {
              const hFreq = candidateFreq * h;
              const hBin = hzToBin(hFreq);
              if (hBin < aggregatedMagnitudes.length && aggregatedMagnitudes[hBin] > candidateMag * 0.2) {
                hasHarmonics = true;
                break;
              }
            }
            if (hasHarmonics) {
              bestLowerFreq = candidateFreq;
              bestLowerMag = candidateMag;
              fundamentalBin = candidateBin;
              fundamentalHz = candidateFreq;
              console.log(`Corrected fundamental from ${fundamentalHz * divisor}Hz to ${candidateFreq}Hz (divisor: ${divisor})`);
            }
          }
        }
      }
    }
  }

  const estimatedRPM = Math.round(fundamentalHz * 60);
  
  // Debug logging - comprehensive analysis
  let maxMagnitudeInSpectrum = 0;
  let sampleMagnitudes: number[] = [];
  for (let i = 0; i < Math.min(100, aggregatedMagnitudes.length); i++) {
    if (aggregatedMagnitudes[i] > maxMagnitudeInSpectrum) {
      maxMagnitudeInSpectrum = aggregatedMagnitudes[i];
    }
    if (i % 10 === 0) {
      sampleMagnitudes.push(aggregatedMagnitudes[i]);
    }
  }
  
  // Check what frequencies we're actually looking at
  const minBinFreq = binToHz(minBin);
  const maxBinFreq = binToHz(maxBin);
  const overallMaxFreq = binToHz(overallMaxBin);
  
  console.log('Analysis debug:', {
    sampleRate,
    fftSize,
    windowSize,
    channelDataLength: channelData.length,
    aggregatedMagnitudesLength: aggregatedMagnitudes.length,
    overallMaxMag,
    overallMaxBin,
    overallMaxFreq,
    minBin,
    maxBin,
    minBinFreq,
    maxBinFreq,
    maxMag,
    fundamentalBin,
    fundamentalHz,
    estimatedRPM,
    maxMagnitudeInSpectrum,
    sampleMagnitudes: sampleMagnitudes.slice(0, 10),
    firstFewBins: aggregatedMagnitudes.slice(0, 20),
  });
  
  // Determine RPM context
  let rpmContext = '';
  if (estimatedRPM < 500) {
    rpmContext = 'very low idle or engine off';
  } else if (estimatedRPM < 700) {
    rpmContext = 'low idle';
  } else if (estimatedRPM < 1000) {
    rpmContext = 'normal idle range';
  } else if (estimatedRPM < 2000) {
    rpmContext = 'low RPM operation';
  } else if (estimatedRPM < 3000) {
    rpmContext = 'moderate RPM';
  } else {
    rpmContext = 'high RPM operation';
  }

  // Normalize magnitudes for visualization (0-1 scale)
  // Use a loop instead of spreading to avoid stack overflow
  let maxMagnitude = 0;
  for (let i = 0; i < aggregatedMagnitudes.length; i++) {
    if (aggregatedMagnitudes[i] > maxMagnitude) {
      maxMagnitude = aggregatedMagnitudes[i];
    }
  }
  const normalizedMagnitudes = aggregatedMagnitudes.map(mag => 
    maxMagnitude > 0 ? mag / maxMagnitude : 0
  );

  // Build spectrum data for visualization
  const spectrum: SpectrumDataPoint[] = [];
  for (let i = 0; i < aggregatedMagnitudes.length; i++) {
    const freq = binToHz(i);
    if (freq <= 10000) { // Limit to 10 kHz for engine sounds
      spectrum.push({
        frequency: freq,
        magnitude: aggregatedMagnitudes[i],
        normalizedMagnitude: normalizedMagnitudes[i],
      });
    }
  }

  // Diagnostic findings
  const findings: DiagnosticFinding[] = [];

  // 1. Check for ticking/clicking (high energy in 3-5 kHz range)
  const tickingStartBin = hzToBin(3000);
  const tickingEndBin = hzToBin(5000);
  let tickingEnergy = 0;
  for (let i = tickingStartBin; i <= tickingEndBin && i < aggregatedMagnitudes.length; i++) {
    tickingEnergy += aggregatedMagnitudes[i];
  }
  const avgTickingEnergy = tickingEnergy / (tickingEndBin - tickingStartBin + 1);
  const baselineEnergy = aggregatedMagnitudes.slice(0, hzToBin(1000)).reduce((a, b) => a + b, 0) / hzToBin(1000);
  
  if (avgTickingEnergy > baselineEnergy * 2.5) {
    const confidence = Math.min(95, Math.round((avgTickingEnergy / baselineEnergy - 2.5) * 20));
    findings.push({
      title: 'High energy 3–5 kHz → ticking/clicking noise present',
      description: 'Elevated high-frequency energy suggests mechanical clicking or ticking, possibly from valve train, lifters, or injectors.',
      confidence: confidence,
      severity: confidence > 70 ? 'warning' : 'normal',
    });
  }

  // 2. Check for misfire (half-order vibrations)
  // Misfire creates harmonics at 0.5x, 1.5x, 2.5x the fundamental frequency
  if (fundamentalHz > 5) { // Only check if we have a valid fundamental
    const halfOrder1 = fundamentalHz * 0.5;
    const halfOrder2 = fundamentalHz * 1.5;
    const halfOrder3 = fundamentalHz * 2.5;
    
    const halfOrder1Bin = hzToBin(halfOrder1);
    const halfOrder2Bin = hzToBin(halfOrder2);
    const halfOrder3Bin = hzToBin(halfOrder3);
    
    const halfOrderEnergy = (
      (halfOrder1Bin < aggregatedMagnitudes.length ? aggregatedMagnitudes[halfOrder1Bin] : 0) +
      (halfOrder2Bin < aggregatedMagnitudes.length ? aggregatedMagnitudes[halfOrder2Bin] : 0) +
      (halfOrder3Bin < aggregatedMagnitudes.length ? aggregatedMagnitudes[halfOrder3Bin] : 0)
    ) / 3;
    
    // Compare to expected harmonic energy
    const expectedHarmonicEnergy = maxMag * 0.3; // Normal harmonics are ~30% of fundamental
    
    if (halfOrderEnergy > expectedHarmonicEnergy * 1.5) {
      const confidence = Math.min(90, Math.round((halfOrderEnergy / expectedHarmonicEnergy - 1.5) * 30));
      findings.push({
        title: 'Half-order vibration detected → likely misfire',
        description: 'Unusual half-order harmonics detected, which typically indicate cylinder misfire or irregular combustion.',
        confidence: confidence,
        severity: confidence > 60 ? 'critical' : 'warning',
      });
    }
  }

  // 3. Check for knocking/pinging (high energy in 5-8 kHz range)
  const knockingStartBin = hzToBin(5000);
  const knockingEndBin = hzToBin(8000);
  let knockingEnergy = 0;
  for (let i = knockingStartBin; i <= knockingEndBin && i < aggregatedMagnitudes.length; i++) {
    knockingEnergy += aggregatedMagnitudes[i];
  }
  const avgKnockingEnergy = knockingEnergy / (knockingEndBin - knockingStartBin + 1);
  
  if (avgKnockingEnergy > baselineEnergy * 3) {
    const confidence = Math.min(85, Math.round((avgKnockingEnergy / baselineEnergy - 3) * 15));
    findings.push({
      title: 'High energy 5–8 kHz → engine knocking/pinging detected',
      description: 'Elevated energy in the knocking frequency range suggests pre-ignition or detonation issues.',
      confidence: confidence,
      severity: 'critical',
    });
  }

  // 4. Check for low-frequency rumble (exhaust or bearing issues)
  const rumbleStartBin = hzToBin(50);
  const rumbleEndBin = hzToBin(200);
  let rumbleEnergy = 0;
  for (let i = rumbleStartBin; i <= rumbleEndBin && i < aggregatedMagnitudes.length; i++) {
    rumbleEnergy += aggregatedMagnitudes[i];
  }
  const avgRumbleEnergy = rumbleEnergy / (rumbleEndBin - rumbleStartBin + 1);
  
  if (avgRumbleEnergy > maxMag * 0.8 && estimatedRPM > 500) {
    const confidence = Math.min(75, Math.round((avgRumbleEnergy / maxMag - 0.8) * 50));
    findings.push({
      title: 'Excessive low-frequency rumble → possible exhaust or bearing issue',
      description: 'Unusually high low-frequency energy may indicate exhaust system problems or bearing wear.',
      confidence: confidence,
      severity: 'warning',
    });
  }

  // 5. RPM assessment
  if (estimatedRPM > 0 && estimatedRPM < 500) {
    findings.push({
      title: `RPM: ${estimatedRPM} → ${rpmContext}`,
      description: 'Engine appears to be at very low RPM or may be off. Ensure engine is running for accurate diagnosis.',
      confidence: 90,
      severity: 'warning',
    });
  } else if (estimatedRPM >= 500) {
    findings.push({
      title: `RPM: ${estimatedRPM} → ${rpmContext}`,
      description: `Engine speed detected at ${estimatedRPM} RPM, which is in the ${rpmContext}.`,
      confidence: 85,
      severity: 'normal',
    });
  }

  // Generate summary sentence
  let summary = '';
  if (findings.length === 0) {
    summary = `Engine running at ${estimatedRPM} RPM with no significant anomalies detected.`;
  } else {
    const criticalFindings = findings.filter(f => f.severity === 'critical');
    const warningFindings = findings.filter(f => f.severity === 'warning');
    
    if (criticalFindings.length > 0) {
      summary = `Engine at ${estimatedRPM} RPM: ${criticalFindings[0].title.toLowerCase()}. ${warningFindings.length > 0 ? `Also detected: ${warningFindings[0].title.toLowerCase()}.` : ''}`;
    } else if (warningFindings.length > 0) {
      summary = `Engine at ${estimatedRPM} RPM: ${warningFindings[0].title.toLowerCase()}.`;
    } else {
      summary = `Engine running at ${estimatedRPM} RPM (${rpmContext}) with normal operation characteristics.`;
    }
  }

  return {
    summary,
    rpm: estimatedRPM,
    rpmContext,
    spectrum,
    findings,
  };
}

