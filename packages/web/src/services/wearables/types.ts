export interface BiometricPoint {
  timestamp: Date;
  value: number;
  source: string;
}

export type StressDataPoint = BiometricPoint; // 0–100 scale
export type HeartRateDataPoint = BiometricPoint; // BPM
export type HRVDataPoint = BiometricPoint; // ms (RMSSD)
export type SpO2DataPoint = BiometricPoint; // percentage

export interface BiometricData {
  stress: StressDataPoint[];
  heartRate: HeartRateDataPoint[];
  hrv: HRVDataPoint[];
  spo2: SpO2DataPoint[];
}

export interface SessionBiometrics {
  sessionId: string;
  sessionStart: Date;
  sessionEnd: Date;
  preSession: BiometricData;
  duringSession: BiometricData;
  postSession: BiometricData;
  averages: {
    preStress?: number;
    postStress?: number;
    stressReduction?: number;
    preHR?: number;
    postHR?: number;
    preHRV?: number;
    postHRV?: number;
  };
}

export interface WearableService {
  providerId: string;
  providerName: string;

  // Real provider sign-in requires server-side OAuth.
  isConnected(): boolean;
  connect(): Promise<boolean>;
  disconnect(): Promise<void>;
  getAuthUrl?(): string;
  handleAuthCallback?(code: string): Promise<boolean>;

  getStressData(start: Date, end: Date): Promise<StressDataPoint[]>;
  getHeartRateData(start: Date, end: Date): Promise<HeartRateDataPoint[]>;
  getHRVData(start: Date, end: Date): Promise<HRVDataPoint[]>;
  getSpO2Data?(start: Date, end: Date): Promise<SpO2DataPoint[]>;

  getSessionBiometrics(
    sessionStart: Date,
    sessionEnd: Date,
    preMinutes?: number,
    postMinutes?: number
  ): Promise<SessionBiometrics>;
}
