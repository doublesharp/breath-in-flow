import type { HeartRateEstimate, IBISample } from '@breath-in-flow/shared';
import type { PulseSensor } from '../constants/pulseSensors';
import { ppgService, type PPGStartOptions } from './ppgService';
import { scgService } from './scgService';
import type { SensorCallbacks } from './sensorTypes';
import { sensorFusionService, type FusedIBISample } from './sensorFusion';
import type {
  MeasurementSensorAdapter,
  MeasurementSession,
  MeasurementStartOutcome,
} from './measurementSession';

export interface PulseSensorCaptureOptions {
  onBeat: (sample: IBISample | FusedIBISample) => void;
  onHeartRateEstimate: (estimate: HeartRateEstimate) => void;
  onQualityChange: (quality: number) => void;
  onError: (error: Error, source: 'camera' | 'motion' | 'single') => void;
  onRawSignal?: (value: number, timestamp: number) => void;
  shouldForwardScgRawInDual?: () => boolean;
  ppgOptions?: Omit<PPGStartOptions, 'callbacks'>;
}

// A session stops an interrupted adapter immediately and again on late
// success. The services already dispose late resources by generation, so a
// second stop would instead release the next session's capture.
function releaseOnce(service: { stop(): void }) {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    service.stop();
  };
}

function cameraAdapter(
  callbacks: SensorCallbacks,
  options?: PulseSensorCaptureOptions['ppgOptions']
): MeasurementSensorAdapter {
  return {
    start: () =>
      options ? ppgService.start({ callbacks, ...options }) : ppgService.start(callbacks),
    stop: releaseOnce(ppgService),
  };
}

function motionAdapter(callbacks: SensorCallbacks): MeasurementSensorAdapter {
  return {
    start: () => {
      scgService.setCallbacks(callbacks);
      return scgService.start();
    },
    stop: releaseOnce(scgService),
  };
}

/**
 * Wires PPG, SCG, and optional dual-sensor fusion into a MeasurementSession.
 * Shared by LabTab and ResonanceAssessment so sensor routing stays identical.
 */
export function startPulseSensorCapture(
  session: MeasurementSession,
  sensorMode: PulseSensor,
  options: PulseSensorCaptureOptions
): Promise<MeasurementStartOutcome> {
  if (sensorMode === 'dual') {
    sensorFusionService.reset();
    sensorFusionService.setCallbacks({
      onFusedIBI: options.onBeat,
      onQualityChange: options.onQualityChange,
    });

    // Detected beats flow through fusion exactly once. If only one sensor sees
    // a beat, fusion emits that source after its short match window.
    const ppgCallbacks: SensorCallbacks = {
      onIBI: (sample) => sensorFusionService.addPPGSample(sample),
      onHeartRateEstimate: options.onHeartRateEstimate,
      ...(options.onRawSignal ? { onRawSignal: options.onRawSignal } : {}),
      onQualityChange: (quality) => sensorFusionService.setSourceQuality('ppg', quality),
      onError: (error) => options.onError(error, 'camera'),
    };
    const scgCallbacks: SensorCallbacks = {
      onIBI: (sample) => sensorFusionService.addSCGSample(sample),
      onHeartRateEstimate: options.onHeartRateEstimate,
      ...(options.onRawSignal
        ? {
            onRawSignal: (value, timestamp) => {
              if (options.shouldForwardScgRawInDual?.()) options.onRawSignal?.(value, timestamp);
            },
          }
        : {}),
      onQualityChange: (quality) => sensorFusionService.setSourceQuality('scg', quality),
      onError: (error) => options.onError(error, 'motion'),
    };

    return session.start({
      ppg: cameraAdapter(ppgCallbacks, options.ppgOptions),
      scg: motionAdapter(scgCallbacks),
    });
  }

  const callbacks: SensorCallbacks = {
    onIBI: options.onBeat,
    onHeartRateEstimate: options.onHeartRateEstimate,
    ...(options.onRawSignal ? { onRawSignal: options.onRawSignal } : {}),
    onQualityChange: options.onQualityChange,
    onError: (error) => options.onError(error, 'single'),
  };

  return session.start(
    sensorMode === 'camera'
      ? { ppg: cameraAdapter(callbacks, options.ppgOptions) }
      : { scg: motionAdapter(callbacks) }
  );
}
