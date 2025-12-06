
import FFT from 'fft.js';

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
  const channelData = audioBuffer.getChannelData(0);        // mono float32 array
  const sampleRate = audioBuffer.sampleRate;

  // Use larger FFT for better frequency resolution
  const fftSize = 8192;
  const fft = new FFT(fftSize);
  
  // Process multiple windows across the 5-second clip for better analysis
  const numWindows = Math.floor(channelData.length / (fftSize / 2)); // 50% overlap
  const windowSize = Math.min(10, numWindows); // Analyze up to 10 windows
  
  // Aggregate magnitudes across windows
  const aggregatedMagnitudes = new Array(fftSize / 2).fill(0);
  
  for (let w = 0; w < windowSize; w++) {
    const startIdx = Math.floor(w * (fftSize / 2));
    const endIdx = Math.min(startIdx + fftSize, channelData.length);
    
    // Apply window function (Hann window) to reduce spectral leakage
    const input = new Array(fftSize).fill(0);
    for (let i = 0; i < endIdx - startIdx; i++) {
      const windowValue = 0.5 * (1 - Math.cos(2 * Math.PI * i / (endIdx - startIdx - 1)));
      input[i] = channelData[startIdx + i] * windowValue;
    }

    const out = fft.createComplexArray();
    fft.transform(out, input);

    // Accumulate magnitudes
    for (let i = 0; i < fftSize / 2; i++) {
      const real = out[i * 2];
      const imag = out[i * 2 + 1];
      const magnitude = Math.sqrt(real * real + imag * imag);
      aggregatedMagnitudes[i] += magnitude;
    }
  }
  
  // Average the magnitudes
  aggregatedMagnitudes.forEach((mag, i) => {
    aggregatedMagnitudes[i] = mag / windowSize;
  });

  // Helper to get Hz of a bin
  const binToHz = (bin: number) => bin * sampleRate / fftSize;
  
  // Helper to get bin for a frequency
  const hzToBin = (hz: number) => Math.round(hz * fftSize / sampleRate);

  // Find fundamental frequency (strongest below 200 Hz for RPM estimation)
  let maxMag = 0;
  let fundamentalBin = 0;
  for (let i = 2; i < aggregatedMagnitudes.length; i++) {
    if (binToHz(i) > 200) break;
    if (aggregatedMagnitudes[i] > maxMag) {
      maxMag = aggregatedMagnitudes[i];
      fundamentalBin = i;
    }
  }

  const fundamentalHz = binToHz(fundamentalBin);
  const estimatedRPM = Math.round(fundamentalHz * 60);
  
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
  const maxMagnitude = Math.max(...aggregatedMagnitudes);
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