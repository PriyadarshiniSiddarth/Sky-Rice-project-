import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

type GrowthStageName =
  | 'Germination'
  | 'Seedling'
  | 'Tillering'
  | 'Panicle Initiation'
  | 'Flowering'
  | 'Grain Filling'
  | 'Maturity';

type ControlMode = 'AUTO' | 'MANUAL' | 'AI_RECOMMENDATION';
type DeviceConnectivityStatus = 'ONLINE' | 'OFFLINE' | 'SIMULATED';
type HardwareMode = 'REAL_HARDWARE' | 'SIMULATED';
type ActuatorSource = 'AUTO' | 'MANUAL' | 'AI_APPROVED' | 'SAFETY_FALLBACK';

interface SensorReadingPayload {
  device_id: string;
  temperature: number;
  humidity: number;
  soil_moisture: number;
  light_intensity: number;
  ppfd: number;
  water_level: number;
  ph: number;
  ec: number;
  co2: number;
  water_temperature: number;
  nitrogen?: number;
  phosphorus?: number;
  potassium?: number;
  timestamp: string;
}

interface ActuatorState {
  ledIntensity: number;
  coolingFan: boolean;
  exhaustFan: boolean;
  circulationFan: boolean;
  heater: boolean;
  humidifier: boolean;
  dehumidifier: boolean;
  waterPump: boolean;
  solenoidValve: boolean;
  nutrientPumpA: boolean;
  nutrientPumpB: boolean;
  phDownPump: boolean;
  co2Valve: boolean;
  lastSource: ActuatorSource;
  updatedAt: string;
}

interface StageTargets {
  tempMin: number;
  tempMax: number;
  humidityMin: number;
  humidityMax: number;
  soilMoistureMin: number;
  soilMoistureMax: number;
  ppfdTarget: number;
  photoperiodHours: number;
  waterLevelTarget: number;
  phMin: number;
  phMax: number;
  ecMin: number;
  ecMax: number;
  co2Target: number;
}

interface SafetyConfig {
  maxPumpRuntimeSec: number;
  maxNutrientDoseMl: number;
  lowWaterCutoffPct: number;
  overTempCutoffC: number;
  highCo2AlertPpm: number;
  offlineTimeoutSec: number;
  actuatorTimeoutSec: number;
}

interface DeviceState {
  deviceId: string;
  chamberId: string;
  name: string;
  firmwareVersion: string;
  hardwareMode: HardwareMode;
  status: DeviceConnectivityStatus;
  pollIntervalSec: number;
  lastReceivedAt: string | null;
  lastReceivedMs: number;
  latestReading: SensorReadingPayload | null;
  sensorFaults: string[];
  actuators: ActuatorState;
  controlMode: ControlMode;
  emergencyStop: boolean;
  safetyInterlocks: string[];
  history: SensorReadingPayload[];
  actionLog: Array<{
    id: string;
    timestamp: string;
    source: ActuatorSource;
    action: string;
    detail: string;
  }>;
  lightsOnHour: number;
  lightsOffHour: number;
  autoStageLighting: boolean;
  waterConsumedLitersToday: number;
  lightingEnergyKwhToday: number;
  pumpStartedAtMs: number | null;
  activeTargets: StageTargets;
  currentStage: GrowthStageName;
  varietyName: string;
}

const safetyConfig: SafetyConfig = {
  maxPumpRuntimeSec: 90,
  maxNutrientDoseMl: 50,
  lowWaterCutoffPct: 15,
  overTempCutoffC: 38,
  highCo2AlertPpm: 1600,
  offlineTimeoutSec: 30,
  actuatorTimeoutSec: 180,
};

function defaultActuators(source: ActuatorSource = 'AUTO'): ActuatorState {
  return {
    ledIntensity: 78,
    coolingFan: false,
    exhaustFan: false,
    circulationFan: true,
    heater: false,
    humidifier: false,
    dehumidifier: false,
    waterPump: false,
    solenoidValve: false,
    nutrientPumpA: false,
    nutrientPumpB: false,
    phDownPump: false,
    co2Valve: false,
    lastSource: source,
    updatedAt: new Date().toISOString(),
  };
}

function buildInitialHistory(deviceId: string): SensorReadingPayload[] {
  const now = Date.now();
  const points: SensorReadingPayload[] = [];
  for (let i = 23; i >= 0; i--) {
    const t = new Date(now - i * 15 * 60 * 1000);
    const wave = Math.sin((24 - i) * 0.35);
    points.push({
      device_id: deviceId,
      temperature: Number((27.8 + wave * 0.7).toFixed(2)),
      humidity: Number((74.0 - wave * 2.1).toFixed(1)),
      soil_moisture: Number((76.5 - (24 - i) * 0.08).toFixed(1)),
      light_intensity: 24500,
      ppfd: 465,
      water_level: Number((68.0 - (24 - i) * 0.12).toFixed(1)),
      ph: Number((6.12 + wave * 0.06).toFixed(2)),
      ec: Number((1.48 - wave * 0.04).toFixed(2)),
      co2: Math.round(725 + wave * 35),
      water_temperature: Number((24.6 + wave * 0.3).toFixed(2)),
      nitrogen: 142,
      phosphorus: 48,
      potassium: 165,
      timestamp: t.toISOString(),
    });
  }
  return points;
}

const deviceStore = new Map<string, DeviceState>();

function seedInitialDevices(): void {
  const nowIso = new Date().toISOString();
  const simHistory = buildInitialHistory('SKYRICE_ESP32_001');
  deviceStore.set('SKYRICE_ESP32_001', {
    deviceId: 'SKYRICE_ESP32_001',
    chamberId: 'chamber_alpha',
    name: 'Chamber Alpha — Primary Node (Simulated)',
    firmwareVersion: 'v2.4.0-esp32',
    hardwareMode: 'SIMULATED',
    status: 'SIMULATED',
    pollIntervalSec: 3,
    lastReceivedAt: nowIso,
    lastReceivedMs: Date.now(),
    latestReading: simHistory[simHistory.length - 1],
    sensorFaults: [],
    actuators: defaultActuators('AUTO'),
    controlMode: 'AUTO',
    emergencyStop: false,
    safetyInterlocks: [],
    history: simHistory,
    actionLog: [
      {
        id: 'act_init_1',
        timestamp: nowIso,
        source: 'AUTO',
        action: 'Chamber Simulation Initialized',
        detail: 'Running closed-loop Tillering stage regulation for IR64.',
      },
    ],
    lightsOnHour: 6,
    lightsOffHour: 20,
    autoStageLighting: true,
    waterConsumedLitersToday: 4.8,
    lightingEnergyKwhToday: 2.34,
    pumpStartedAtMs: null,
    currentStage: 'Tillering',
    varietyName: 'IR64 (Indica High-Yield)',
    activeTargets: {
      tempMin: 26,
      tempMax: 31,
      humidityMin: 68,
      humidityMax: 80,
      soilMoistureMin: 72,
      soilMoistureMax: 85,
      ppfdTarget: 480,
      photoperiodHours: 14,
      waterLevelTarget: 65,
      phMin: 5.8,
      phMax: 6.5,
      ecMin: 1.2,
      ecMax: 1.8,
      co2Target: 750,
    },
  });

  deviceStore.set('SKYRICE_ESP32_002', {
    deviceId: 'SKYRICE_ESP32_002',
    chamberId: 'chamber_beta',
    name: 'Chamber Beta — Hardware Node',
    firmwareVersion: 'v2.4.0-esp32',
    hardwareMode: 'REAL_HARDWARE',
    status: 'OFFLINE',
    pollIntervalSec: 5,
    lastReceivedAt: null,
    lastReceivedMs: 0,
    latestReading: null,
    sensorFaults: ['Awaiting initial HTTP telemetry packet from physical ESP32'],
    actuators: { ...defaultActuators('SAFETY_FALLBACK'), ledIntensity: 0, circulationFan: false },
    controlMode: 'AUTO',
    emergencyStop: false,
    safetyInterlocks: ['Offline Safe Fallback Active'],
    history: [],
    actionLog: [
      {
        id: 'act_init_2',
        timestamp: nowIso,
        source: 'SAFETY_FALLBACK',
        action: 'Hardware Node Standby',
        detail: 'Awaiting POST /api/iot/telemetry from physical ESP32 SKYRICE_ESP32_002.',
      },
    ],
    lightsOnHour: 6,
    lightsOffHour: 20,
    autoStageLighting: true,
    waterConsumedLitersToday: 0,
    lightingEnergyKwhToday: 0,
    pumpStartedAtMs: null,
    currentStage: 'Seedling',
    varietyName: 'Koshihikari (Japonica Premium)',
    activeTargets: {
      tempMin: 22,
      tempMax: 27,
      humidityMin: 70,
      humidityMax: 82,
      soilMoistureMin: 75,
      soilMoistureMax: 85,
      ppfdTarget: 260,
      photoperiodHours: 14,
      waterLevelTarget: 45,
      phMin: 5.6,
      phMax: 6.3,
      ecMin: 0.7,
      ecMax: 1.1,
      co2Target: 600,
    },
  });
}

seedInitialDevices();

function pushActionLog(device: DeviceState, source: ActuatorSource, action: string, detail: string): void {
  device.actionLog.unshift({
    id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    source,
    action,
    detail,
  });
  if (device.actionLog.length > 60) {
    device.actionLog.length = 60;
  }
}

function validateSensorPayload(body: Record<string, unknown>): {
  valid: boolean;
  faults: string[];
  normalized: SensorReadingPayload | null;
} {
  const faults: string[] = [];
  const deviceId = typeof body.device_id === 'string' && body.device_id.trim() ? body.device_id.trim() : '';
  if (!deviceId) {
    return { valid: false, faults: ['Missing device_id'], normalized: null };
  }

  const checkNum = (key: string, min: number, max: number, fallback: number): number => {
    const raw = body[key];
    if (typeof raw !== 'number' || Number.isNaN(raw) || !Number.isFinite(raw)) {
      faults.push(`Missing or NaN reading for ${key}`);
      return fallback;
    }
    if (raw < min || raw > max) {
      faults.push(`Abnormal out-of-range ${key}: ${raw} (expected ${min}..${max})`);
      return Math.min(max, Math.max(min, raw));
    }
    return raw;
  };

  const temperature = checkNum('temperature', -10, 70, 25);
  const humidity = checkNum('humidity', 0, 100, 70);
  const soil_moisture = checkNum('soil_moisture', 0, 100, 65);
  const light_intensity = checkNum('light_intensity', 0, 150000, 0);
  const ppfd = checkNum('ppfd', 0, 3000, 0);
  const water_level = checkNum('water_level', 0, 100, 0);
  const ph = checkNum('ph', 0, 14, 6.2);
  const ec = checkNum('ec', 0, 10, 1.2);
  const co2 = checkNum('co2', 0, 10000, 450);
  const water_temperature = checkNum('water_temperature', 0, 60, 24);

  const timestamp = typeof body.timestamp === 'string' && body.timestamp.length >= 10
    ? body.timestamp
    : new Date().toISOString();

  const normalized: SensorReadingPayload = {
    device_id: deviceId,
    temperature,
    humidity,
    soil_moisture,
    light_intensity,
    ppfd,
    water_level,
    ph,
    ec,
    co2,
    water_temperature,
    nitrogen: typeof body.nitrogen === 'number' ? body.nitrogen : undefined,
    phosphorus: typeof body.phosphorus === 'number' ? body.phosphorus : undefined,
    potassium: typeof body.potassium === 'number' ? body.potassium : undefined,
    timestamp,
  };

  return { valid: faults.length === 0, faults, normalized };
}

function applySafetyAndAutoControl(device: DeviceState): void {
  const reading = device.latestReading;
  const interlocks: string[] = [];

  if (device.emergencyStop) {
    interlocks.push('EMERGENCY STOP LATCHED');
    device.actuators = {
      ...defaultActuators('SAFETY_FALLBACK'),
      ledIntensity: 0,
      circulationFan: false,
      coolingFan: false,
      exhaustFan: false,
    };
    device.pumpStartedAtMs = null;
    device.safetyInterlocks = interlocks;
    return;
  }

  if (device.status === 'OFFLINE') {
    interlocks.push('Offline Safe Fallback Active');
    device.actuators.waterPump = false;
    device.actuators.solenoidValve = false;
    device.actuators.nutrientPumpA = false;
    device.actuators.nutrientPumpB = false;
    device.actuators.phDownPump = false;
    device.actuators.heater = false;
    device.actuators.co2Valve = false;
    device.actuators.lastSource = 'SAFETY_FALLBACK';
    device.pumpStartedAtMs = null;
    device.safetyInterlocks = interlocks;
    return;
  }

  if (!reading) {
    device.safetyInterlocks = interlocks;
    return;
  }

  // Low-water dry-run protection
  if (reading.water_level < safetyConfig.lowWaterCutoffPct) {
    interlocks.push(`Low-Water Dry-Run Protection (<${safetyConfig.lowWaterCutoffPct}%)`);
    if (device.actuators.waterPump) {
      device.actuators.waterPump = false;
      device.actuators.solenoidValve = false;
      device.actuators.lastSource = 'SAFETY_FALLBACK';
      device.pumpStartedAtMs = null;
      pushActionLog(device, 'SAFETY_FALLBACK', 'Pump Halted (Low Water)', `Reservoir at ${reading.water_level.toFixed(1)}%.`);
    }
  }

  // Over-temperature protection
  if (reading.temperature >= safetyConfig.overTempCutoffC) {
    interlocks.push(`Over-Temperature Protection (>=${safetyConfig.overTempCutoffC}°C)`);
    device.actuators.heater = false;
    device.actuators.coolingFan = true;
    device.actuators.exhaustFan = true;
    device.actuators.lastSource = 'SAFETY_FALLBACK';
  }

  // High CO2 alert & purge ventilation
  if (reading.co2 >= safetyConfig.highCo2AlertPpm) {
    interlocks.push(`High CO2 Purge (>=${safetyConfig.highCo2AlertPpm} ppm)`);
    device.actuators.co2Valve = false;
    device.actuators.exhaustFan = true;
  }

  // Max pump runtime guard
  if (device.actuators.waterPump) {
    if (!device.pumpStartedAtMs) {
      device.pumpStartedAtMs = Date.now();
    } else if ((Date.now() - device.pumpStartedAtMs) / 1000 > safetyConfig.maxPumpRuntimeSec) {
      interlocks.push(`Max Pump Runtime Exceeded (${safetyConfig.maxPumpRuntimeSec}s)`);
      device.actuators.waterPump = false;
      device.actuators.solenoidValve = false;
      device.actuators.lastSource = 'SAFETY_FALLBACK';
      device.pumpStartedAtMs = null;
      pushActionLog(device, 'SAFETY_FALLBACK', 'Pump Timeout Cutoff', `Stopped after ${safetyConfig.maxPumpRuntimeSec}s max runtime.`);
    }
  } else {
    device.pumpStartedAtMs = null;
  }

  // Sensor failure safe fallback
  if (device.sensorFaults.length > 0) {
    interlocks.push('Sensor Validation Fault Guard');
    device.actuators.nutrientPumpA = false;
    device.actuators.nutrientPumpB = false;
    device.actuators.phDownPump = false;
  }

  // AUTO MODE closed-loop regulation
  if (device.controlMode === 'AUTO' && device.sensorFaults.length === 0) {
    const t = device.activeTargets;
    let changed = false;

    // Temperature control
    if (reading.temperature > t.tempMax && !device.actuators.coolingFan) {
      device.actuators.coolingFan = true;
      device.actuators.heater = false;
      changed = true;
    } else if (reading.temperature < t.tempMin && reading.temperature < safetyConfig.overTempCutoffC && !device.actuators.heater) {
      device.actuators.heater = true;
      device.actuators.coolingFan = false;
      changed = true;
    } else if (reading.temperature >= t.tempMin && reading.temperature <= t.tempMax) {
      if (device.actuators.coolingFan || device.actuators.heater) {
        device.actuators.coolingFan = false;
        device.actuators.heater = false;
        changed = true;
      }
    }

    // Humidity control
    if (reading.humidity < t.humidityMin && !device.actuators.humidifier) {
      device.actuators.humidifier = true;
      device.actuators.dehumidifier = false;
      changed = true;
    } else if (reading.humidity > t.humidityMax && !device.actuators.dehumidifier) {
      device.actuators.dehumidifier = true;
      device.actuators.humidifier = false;
      device.actuators.exhaustFan = true;
      changed = true;
    } else if (reading.humidity >= t.humidityMin && reading.humidity <= t.humidityMax) {
      if (device.actuators.humidifier || device.actuators.dehumidifier) {
        device.actuators.humidifier = false;
        device.actuators.dehumidifier = false;
        changed = true;
      }
    }

    // Soil moisture & water pump (only if water_level >= cutoff)
    if (reading.soil_moisture < t.soilMoistureMin && reading.water_level >= safetyConfig.lowWaterCutoffPct) {
      if (!device.actuators.waterPump) {
        device.actuators.waterPump = true;
        device.actuators.solenoidValve = true;
        device.pumpStartedAtMs = Date.now();
        changed = true;
        pushActionLog(device, 'AUTO', 'Auto Irrigation Started', `Soil moisture ${reading.soil_moisture.toFixed(1)}% < ${t.soilMoistureMin}% target.`);
      }
    } else if (reading.soil_moisture >= t.soilMoistureMax - 2 && device.actuators.waterPump) {
      device.actuators.waterPump = false;
      device.actuators.solenoidValve = false;
      device.pumpStartedAtMs = null;
      changed = true;
    }

    // CO2 control
    if (reading.co2 < t.co2Target - 60 && reading.co2 < safetyConfig.highCo2AlertPpm) {
      if (!device.actuators.co2Valve) {
        device.actuators.co2Valve = true;
        changed = true;
      }
    } else if (reading.co2 >= t.co2Target + 40 && device.actuators.co2Valve) {
      device.actuators.co2Valve = false;
      changed = true;
    }

    // Photoperiod & stage-based LED target
    if (device.autoStageLighting) {
      const hour = new Date().getHours();
      const inDayWindow = device.lightsOnHour < device.lightsOffHour
        ? hour >= device.lightsOnHour && hour < device.lightsOffHour
        : hour >= device.lightsOnHour || hour < device.lightsOffHour;
      const targetLed = inDayWindow ? Math.min(100, Math.round((t.ppfdTarget / 650) * 100)) : 0;
      if (Math.abs(device.actuators.ledIntensity - targetLed) >= 3) {
        device.actuators.ledIntensity = targetLed;
        changed = true;
      }
    }

    if (changed) {
      device.actuators.lastSource = 'AUTO';
      device.actuators.updatedAt = new Date().toISOString();
    }
  }

  device.safetyInterlocks = interlocks;
}

// Background simulation + offline watchdog loop (every 3s)
setInterval(() => {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  for (const device of deviceStore.values()) {
    if (device.hardwareMode === 'REAL_HARDWARE') {
      if (device.lastReceivedMs > 0 && (nowMs - device.lastReceivedMs) / 1000 > safetyConfig.offlineTimeoutSec) {
        if (device.status !== 'OFFLINE') {
          device.status = 'OFFLINE';
          pushActionLog(device, 'SAFETY_FALLBACK', 'ESP32 Offline Watchdog', `No telemetry received for >${safetyConfig.offlineTimeoutSec}s. Safe fallback applied.`);
        }
      }
      applySafetyAndAutoControl(device);
      continue;
    }

    // SIMULATED physics step (explicitly labeled SIMULATED)
    device.status = 'SIMULATED';
    const prev = device.latestReading || buildInitialHistory(device.deviceId).slice(-1)[0];
    const act = device.actuators;

    const ledHeat = (act.ledIntensity / 100) * 0.14;
    const tempDelta =
      (act.heater ? 0.25 : 0) -
      (act.coolingFan ? 0.32 : 0) -
      (act.exhaustFan ? 0.12 : 0) +
      ledHeat -
      0.04 +
      (Math.random() - 0.5) * 0.08;

    const humDelta =
      (act.humidifier ? 0.65 : 0) -
      (act.dehumidifier ? 0.75 : 0) -
      (act.exhaustFan ? 0.35 : 0) +
      0.06 +
      (Math.random() - 0.5) * 0.25;

    const soilDelta =
      (act.waterPump ? 1.45 : -0.09) + (Math.random() - 0.5) * 0.06;

    const waterLevelDelta =
      (act.waterPump ? -0.22 : -0.01) + (Math.random() - 0.5) * 0.02;

    const co2Delta =
      (act.co2Valve ? 24 : -6) -
      (act.exhaustFan ? 18 : 0) +
      (Math.random() - 0.5) * 4;

    const phDelta =
      (act.phDownPump ? -0.05 : 0.003) + (Math.random() - 0.5) * 0.01;

    const ecDelta =
      (act.nutrientPumpA || act.nutrientPumpB ? 0.05 : -0.004) + (Math.random() - 0.5) * 0.01;

    const nextPpfd = Math.round((act.ledIntensity / 100) * 620 + (Math.random() - 0.5) * 8);
    const nextLux = Math.round(nextPpfd * 52.5);

    const nextReading: SensorReadingPayload = {
      device_id: device.deviceId,
      temperature: Number(Math.min(45, Math.max(15, prev.temperature + tempDelta)).toFixed(2)),
      humidity: Number(Math.min(98, Math.max(30, prev.humidity + humDelta)).toFixed(1)),
      soil_moisture: Number(Math.min(98, Math.max(15, prev.soil_moisture + soilDelta)).toFixed(1)),
      light_intensity: Math.max(0, nextLux),
      ppfd: Math.max(0, nextPpfd),
      water_level: Number(Math.min(100, Math.max(5, prev.water_level + waterLevelDelta)).toFixed(1)),
      ph: Number(Math.min(8.5, Math.max(4.2, prev.ph + phDelta)).toFixed(2)),
      ec: Number(Math.min(3.5, Math.max(0.2, prev.ec + ecDelta)).toFixed(2)),
      co2: Math.round(Math.min(2500, Math.max(350, prev.co2 + co2Delta))),
      water_temperature: Number(Math.min(35, Math.max(16, prev.water_temperature + (Math.random() - 0.5) * 0.08)).toFixed(2)),
      nitrogen: prev.nitrogen ?? 142,
      phosphorus: prev.phosphorus ?? 48,
      potassium: prev.potassium ?? 165,
      timestamp: nowIso,
    };

    if (act.waterPump) {
      device.waterConsumedLitersToday = Number((device.waterConsumedLitersToday + 0.04).toFixed(2));
    }
    device.lightingEnergyKwhToday = Number(
      (device.lightingEnergyKwhToday + (act.ledIntensity / 100) * 0.00025).toFixed(3)
    );

    device.latestReading = nextReading;
    device.lastReceivedAt = nowIso;
    device.lastReceivedMs = nowMs;
    device.sensorFaults = [];
    device.history.push(nextReading);
    if (device.history.length > 120) {
      device.history.shift();
    }

    applySafetyAndAutoControl(device);
  }
}, 3000);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in server environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function serializeDevice(d: DeviceState) {
  return {
    deviceId: d.deviceId,
    chamberId: d.chamberId,
    name: d.name,
    firmwareVersion: d.firmwareVersion,
    hardwareMode: d.hardwareMode,
    status: d.status,
    pollIntervalSec: d.pollIntervalSec,
    lastReceivedAt: d.lastReceivedAt,
    latestReading: d.latestReading,
    sensorFaults: d.sensorFaults,
    actuators: d.actuators,
    controlMode: d.controlMode,
    emergencyStop: d.emergencyStop,
    safetyInterlocks: d.safetyInterlocks,
    history: d.history,
    actionLog: d.actionLog,
    lightsOnHour: d.lightsOnHour,
    lightsOffHour: d.lightsOffHour,
    autoStageLighting: d.autoStageLighting,
    waterConsumedLitersToday: d.waterConsumedLitersToday,
    lightingEnergyKwhToday: d.lightingEnergyKwhToday,
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'SkyRice CEA Backend',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      timestamp: new Date().toISOString(),
    });
  });

  // ---------------- IoT Hardware & Simulation APIs ----------------

  app.get('/api/iot/devices', (_req, res) => {
    res.json({
      devices: Array.from(deviceStore.values()).map(serializeDevice),
      safetyConfig,
    });
  });

  app.post('/api/iot/devices/register', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
    const chamberId = typeof body.chamberId === 'string' ? body.chamberId.trim() : 'chamber_custom';
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : `ESP32 Node (${deviceId})`;
    const hardwareMode: HardwareMode = body.hardwareMode === 'SIMULATED' ? 'SIMULATED' : 'REAL_HARDWARE';

    if (!deviceId || !/^[a-zA-Z0-9_-]{3,64}$/.test(deviceId)) {
      res.status(400).json({ error: 'Valid alphanumeric deviceId (3-64 chars) is required.' });
      return;
    }

    const existing = deviceStore.get(deviceId);
    if (existing) {
      existing.name = name;
      existing.chamberId = chamberId;
      existing.hardwareMode = hardwareMode;
      if (hardwareMode === 'REAL_HARDWARE' && existing.status === 'SIMULATED') {
        existing.status = 'OFFLINE';
        existing.latestReading = null;
        existing.lastReceivedAt = null;
        existing.lastReceivedMs = 0;
      }
      res.json({ device: serializeDevice(existing) });
      return;
    }

    const nowIso = new Date().toISOString();
    const initialHistory = hardwareMode === 'SIMULATED' ? buildInitialHistory(deviceId) : [];
    const created: DeviceState = {
      deviceId,
      chamberId,
      name,
      firmwareVersion: 'v2.4.0-esp32',
      hardwareMode,
      status: hardwareMode === 'SIMULATED' ? 'SIMULATED' : 'OFFLINE',
      pollIntervalSec: 5,
      lastReceivedAt: hardwareMode === 'SIMULATED' ? nowIso : null,
      lastReceivedMs: hardwareMode === 'SIMULATED' ? Date.now() : 0,
      latestReading: initialHistory.length > 0 ? initialHistory[initialHistory.length - 1] : null,
      sensorFaults: hardwareMode === 'REAL_HARDWARE' ? ['Awaiting first hardware telemetry packet'] : [],
      actuators: defaultActuators(hardwareMode === 'SIMULATED' ? 'AUTO' : 'SAFETY_FALLBACK'),
      controlMode: 'AUTO',
      emergencyStop: false,
      safetyInterlocks: hardwareMode === 'REAL_HARDWARE' ? ['Offline Safe Fallback Active'] : [],
      history: initialHistory,
      actionLog: [
        {
          id: `act_reg_${Date.now()}`,
          timestamp: nowIso,
          source: 'AUTO',
          action: 'Device Registered',
          detail: `Registered ${deviceId} in ${hardwareMode} mode.`,
        },
      ],
      lightsOnHour: 6,
      lightsOffHour: 20,
      autoStageLighting: true,
      waterConsumedLitersToday: 0,
      lightingEnergyKwhToday: 0,
      pumpStartedAtMs: null,
      currentStage: 'Tillering',
      varietyName: 'IR64 (Indica High-Yield)',
      activeTargets: {
        tempMin: 26, tempMax: 31,
        humidityMin: 68, humidityMax: 80,
        soilMoistureMin: 72, soilMoistureMax: 85,
        ppfdTarget: 480, photoperiodHours: 14,
        waterLevelTarget: 65, phMin: 5.8, phMax: 6.5,
        ecMin: 1.2, ecMax: 1.8, co2Target: 750,
      },
    };
    deviceStore.set(deviceId, created);
    res.status(201).json({ device: serializeDevice(created) });
  });

  app.post('/api/iot/devices/:deviceId/mode', (req, res) => {
    const device = deviceStore.get(req.params.deviceId);
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    const mode = req.body?.hardwareMode === 'SIMULATED' ? 'SIMULATED' : 'REAL_HARDWARE';
    device.hardwareMode = mode;
    if (mode === 'REAL_HARDWARE') {
      device.status = 'OFFLINE';
      device.lastReceivedAt = null;
      device.lastReceivedMs = 0;
      device.latestReading = null;
      device.sensorFaults = ['Switched to REAL_HARDWARE mode — awaiting ESP32 HTTP telemetry'];
      applySafetyAndAutoControl(device);
      pushActionLog(device, 'SAFETY_FALLBACK', 'Switched to Real Hardware Mode', 'Simulator disabled. Awaiting physical ESP32 packet.');
    } else {
      device.status = 'SIMULATED';
      const hist = device.history.length > 0 ? device.history : buildInitialHistory(device.deviceId);
      device.history = hist;
      device.latestReading = hist[hist.length - 1];
      device.lastReceivedAt = new Date().toISOString();
      device.lastReceivedMs = Date.now();
      device.sensorFaults = [];
      pushActionLog(device, 'AUTO', 'Switched to Simulation Mode', 'Running physics-based chamber simulator (clearly flagged SIMULATED).');
    }
    res.json({ device: serializeDevice(device) });
  });

  // Real ESP32 Telemetry Ingestion Endpoint
  app.post('/api/iot/telemetry', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const validation = validateSensorPayload(body);

    if (!validation.normalized) {
      res.status(400).json({ error: 'Invalid telemetry payload', faults: validation.faults });
      return;
    }

    const payload = validation.normalized;
    let device = deviceStore.get(payload.device_id);
    if (!device) {
      device = {
        deviceId: payload.device_id,
        chamberId: 'chamber_auto',
        name: `ESP32 Node (${payload.device_id})`,
        firmwareVersion: 'v2.4.0-esp32',
        hardwareMode: 'REAL_HARDWARE',
        status: 'ONLINE',
        pollIntervalSec: 5,
        lastReceivedAt: new Date().toISOString(),
        lastReceivedMs: Date.now(),
        latestReading: payload,
        sensorFaults: validation.faults,
        actuators: defaultActuators('AUTO'),
        controlMode: 'AUTO',
        emergencyStop: false,
        safetyInterlocks: [],
        history: [payload],
        actionLog: [],
        lightsOnHour: 6,
        lightsOffHour: 20,
        autoStageLighting: true,
        waterConsumedLitersToday: 0,
        lightingEnergyKwhToday: 0,
        pumpStartedAtMs: null,
        currentStage: 'Tillering',
        varietyName: 'IR64 (Indica High-Yield)',
        activeTargets: {
          tempMin: 26, tempMax: 31,
          humidityMin: 68, humidityMax: 80,
          soilMoistureMin: 72, soilMoistureMax: 85,
          ppfdTarget: 480, photoperiodHours: 14,
          waterLevelTarget: 65, phMin: 5.8, phMax: 6.5,
          ecMin: 1.2, ecMax: 1.8, co2Target: 750,
        },
      };
      deviceStore.set(payload.device_id, device);
    }

    device.hardwareMode = 'REAL_HARDWARE';
    device.status = 'ONLINE';
    device.lastReceivedAt = new Date().toISOString();
    device.lastReceivedMs = Date.now();
    device.latestReading = payload;
    device.sensorFaults = validation.faults;
    device.history.push(payload);
    if (device.history.length > 120) {
      device.history.shift();
    }

    applySafetyAndAutoControl(device);

    res.status(validation.valid ? 200 : 207).json({
      accepted: true,
      deviceId: device.deviceId,
      status: device.status,
      faults: validation.faults,
      actuators: device.actuators,
      emergencyStop: device.emergencyStop,
    });
  });

  // Real ESP32 Command Polling Endpoint
  app.get('/api/iot/commands/:deviceId', (req, res) => {
    const device = deviceStore.get(req.params.deviceId);
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    res.json({
      deviceId: device.deviceId,
      emergencyStop: device.emergencyStop,
      controlMode: device.controlMode,
      actuators: device.actuators,
      safetyInterlocks: device.safetyInterlocks,
      serverTime: new Date().toISOString(),
    });
  });

  // Actuator Command Endpoint (with strict hardware safety checks)
  app.post('/api/iot/actuators/:deviceId', (req, res) => {
    const device = deviceStore.get(req.params.deviceId);
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    if (device.emergencyStop) {
      res.status(409).json({ error: 'Emergency stop is latched. Clear emergency stop before actuating hardware.' });
      return;
    }
    if (device.status === 'OFFLINE') {
      res.status(409).json({ error: 'Device is OFFLINE. Refusing unsafe blind actuation.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const source: ActuatorSource =
      body.source === 'AI_APPROVED' ? 'AI_APPROVED' : body.source === 'AUTO' ? 'AUTO' : 'MANUAL';
    const patch = (body.actuators || {}) as Partial<ActuatorState>;
    const reading = device.latestReading;

    // Safety validation before executing
    if (patch.waterPump === true && reading && reading.water_level < safetyConfig.lowWaterCutoffPct) {
      res.status(400).json({
        error: `Safety Block: Reservoir water level (${reading.water_level.toFixed(1)}%) is below dry-run cutoff (${safetyConfig.lowWaterCutoffPct}%).`,
      });
      return;
    }
    if (patch.heater === true && reading && reading.temperature >= safetyConfig.overTempCutoffC) {
      res.status(400).json({
        error: `Safety Block: Chamber temperature (${reading.temperature.toFixed(1)}°C) exceeds over-temp cutoff (${safetyConfig.overTempCutoffC}°C).`,
      });
      return;
    }
    if (typeof body.doseMl === 'number' && body.doseMl > safetyConfig.maxNutrientDoseMl) {
      res.status(400).json({
        error: `Safety Block: Requested dose (${body.doseMl} mL) exceeds maximum safe dose limit (${safetyConfig.maxNutrientDoseMl} mL/cycle).`,
      });
      return;
    }

    if (typeof patch.ledIntensity === 'number') {
      device.actuators.ledIntensity = Math.min(100, Math.max(0, Math.round(patch.ledIntensity)));
    }
    const boolKeys: Array<keyof Omit<ActuatorState, 'ledIntensity' | 'lastSource' | 'updatedAt'>> = [
      'coolingFan', 'exhaustFan', 'circulationFan', 'heater',
      'humidifier', 'dehumidifier', 'waterPump', 'solenoidValve',
      'nutrientPumpA', 'nutrientPumpB', 'phDownPump', 'co2Valve',
    ];
    for (const key of boolKeys) {
      if (typeof patch[key] === 'boolean') {
        device.actuators[key] = patch[key] as boolean;
      }
    }

    if (typeof body.lightsOnHour === 'number') device.lightsOnHour = Math.min(23, Math.max(0, body.lightsOnHour));
    if (typeof body.lightsOffHour === 'number') device.lightsOffHour = Math.min(23, Math.max(0, body.lightsOffHour));
    if (typeof body.autoStageLighting === 'boolean') device.autoStageLighting = body.autoStageLighting;

    device.actuators.lastSource = source;
    device.actuators.updatedAt = new Date().toISOString();

    if (typeof body.doseMl === 'number' && body.doseMl > 0 && device.latestReading) {
      if (patch.nutrientPumpA || patch.nutrientPumpB) {
        device.latestReading.ec = Number((device.latestReading.ec + body.doseMl * 0.008).toFixed(2));
      }
      if (patch.phDownPump) {
        device.latestReading.ph = Number(Math.max(4.5, device.latestReading.ph - body.doseMl * 0.015).toFixed(2));
      }
    }

    pushActionLog(
      device,
      source,
      typeof body.actionLabel === 'string' ? body.actionLabel : 'Actuator State Updated',
      JSON.stringify(patch)
    );

    applySafetyAndAutoControl(device);
    res.json({ device: serializeDevice(device) });
  });

  app.post('/api/iot/control-mode/:deviceId', (req, res) => {
    const device = deviceStore.get(req.params.deviceId);
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    const mode = req.body?.controlMode;
    if (mode !== 'AUTO' && mode !== 'MANUAL' && mode !== 'AI_RECOMMENDATION') {
      res.status(400).json({ error: 'Invalid controlMode' });
      return;
    }
    device.controlMode = mode;
    pushActionLog(device, 'MANUAL', 'Control Mode Changed', `Switched to ${mode} mode.`);
    applySafetyAndAutoControl(device);
    res.json({ device: serializeDevice(device) });
  });

  app.post('/api/iot/targets/:deviceId', (req, res) => {
    const device = deviceStore.get(req.params.deviceId);
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    if (req.body?.targets) {
      device.activeTargets = { ...device.activeTargets, ...req.body.targets };
    }
    if (typeof req.body?.currentStage === 'string') {
      device.currentStage = req.body.currentStage as GrowthStageName;
    }
    if (typeof req.body?.varietyName === 'string') {
      device.varietyName = req.body.varietyName;
    }
    pushActionLog(device, 'AUTO', 'Stage Targets Synchronized', `${device.varietyName} · ${device.currentStage}`);
    applySafetyAndAutoControl(device);
    res.json({ device: serializeDevice(device) });
  });

  app.post('/api/iot/emergency-stop', (req, res) => {
    const engage = req.body?.engage !== false;
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId : null;
    for (const device of deviceStore.values()) {
      if (!deviceId || device.deviceId === deviceId) {
        device.emergencyStop = engage;
        applySafetyAndAutoControl(device);
        pushActionLog(
          device,
          'SAFETY_FALLBACK',
          engage ? 'EMERGENCY STOP ENGAGED' : 'Emergency Stop Cleared',
          engage ? 'All active pumps, valves, heaters, and LEDs halted.' : 'Normal safety interlock monitoring resumed.'
        );
      }
    }
    res.json({
      emergencyStop: engage,
      devices: Array.from(deviceStore.values()).map(serializeDevice),
    });
  });

  app.post('/api/iot/safety-config', (req, res) => {
    const b = req.body as Partial<SafetyConfig>;
    if (typeof b.maxPumpRuntimeSec === 'number') safetyConfig.maxPumpRuntimeSec = Math.min(300, Math.max(10, b.maxPumpRuntimeSec));
    if (typeof b.maxNutrientDoseMl === 'number') safetyConfig.maxNutrientDoseMl = Math.min(100, Math.max(5, b.maxNutrientDoseMl));
    if (typeof b.lowWaterCutoffPct === 'number') safetyConfig.lowWaterCutoffPct = Math.min(40, Math.max(5, b.lowWaterCutoffPct));
    if (typeof b.overTempCutoffC === 'number') safetyConfig.overTempCutoffC = Math.min(45, Math.max(30, b.overTempCutoffC));
    if (typeof b.highCo2AlertPpm === 'number') safetyConfig.highCo2AlertPpm = Math.min(4000, Math.max(800, b.highCo2AlertPpm));
    if (typeof b.offlineTimeoutSec === 'number') safetyConfig.offlineTimeoutSec = Math.min(300, Math.max(10, b.offlineTimeoutSec));
    res.json({ safetyConfig });
  });

  // ---------------- Google Gemini AI Endpoints (Server-Side Only) ----------------

  app.post('/api/ai/recommend', async (req, res) => {
    try {
      const ai = getGeminiClient();
      const {
        reading,
        historySummary,
        varietyName,
        growthStage,
        targets,
        deviceStatus,
        cultivationDays,
        recentAlerts,
      } = req.body;

      const prompt = `You are SkyRice AI, an agricultural technology and controlled-environment rice cultivation specialist.
Analyze the following telemetry and growth context and generate 3 to 5 prioritized, actionable cultivation optimization recommendations.

STRICT RULES:
- Clearly distinguish between MEASURED sensor data, MODEL PREDICTIONS, and RECOMMENDED actions.
- Every recommendation MUST include: parameter, currentCondition, targetCondition, identifiedProblem, recommendedAction, reason, priority (CRITICAL|HIGH|MEDIUM|LOW), and optional proposedActuators (safe boolean/number suggestions for ledIntensity, coolingFan, exhaustFan, circulationFan, humidifier, dehumidifier, waterPump, co2Valve).
- Never claim physical hardware is connected if deviceStatus is SIMULATED or OFFLINE.
- Do not recommend unsafe operations (e.g., running water pump if water_level < 15%).

CONTEXT:
- Rice Variety: ${varietyName}
- Growth Stage: ${growthStage} (Day ${cultivationDays})
- Device Connectivity Status: ${deviceStatus}
- Latest Sensor Reading (Measured): ${JSON.stringify(reading)}
- Stage Target Ranges: ${JSON.stringify(targets)}
- Recent Trend Summary: ${JSON.stringify(historySummary)}
- Recent Alerts: ${JSON.stringify(recentAlerts || [])}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction: 'You are SkyRice AI, a precision controlled-environment rice agronomy advisor. Return structured JSON strictly matching the schema.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING, description: 'Concise overall chamber status separating measured facts from predictions.' },
              recommendations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    parameter: { type: Type.STRING },
                    currentCondition: { type: Type.STRING },
                    targetCondition: { type: Type.STRING },
                    identifiedProblem: { type: Type.STRING },
                    recommendedAction: { type: Type.STRING },
                    reason: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    proposedActuators: {
                      type: Type.OBJECT,
                      properties: {
                        ledIntensity: { type: Type.NUMBER },
                        coolingFan: { type: Type.BOOLEAN },
                        exhaustFan: { type: Type.BOOLEAN },
                        circulationFan: { type: Type.BOOLEAN },
                        humidifier: { type: Type.BOOLEAN },
                        dehumidifier: { type: Type.BOOLEAN },
                        waterPump: { type: Type.BOOLEAN },
                        co2Valve: { type: Type.BOOLEAN },
                      },
                    },
                  },
                  required: [
                    'parameter',
                    'currentCondition',
                    'targetCondition',
                    'identifiedProblem',
                    'recommendedAction',
                    'reason',
                    'priority',
                  ],
                },
              },
            },
            required: ['summary', 'recommendations'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to generate AI recommendations';
      console.error('Gemini /api/ai/recommend error:', msg);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/ai/analyze-crop', async (req, res) => {
    try {
      const ai = getGeminiClient();
      const { imageBase64, mimeType, varietyName, growthStage, reading } = req.body;

      if (!imageBase64 || typeof imageBase64 !== 'string') {
        res.status(400).json({ error: 'imageBase64 is required for crop health analysis.' });
        return;
      }

      const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
      const safeMime = typeof mimeType === 'string' && mimeType.startsWith('image/') ? mimeType : 'image/jpeg';

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: cleanBase64,
              },
            },
            {
              text: `Analyze this indoor rice plant image (Variety: ${varietyName || 'Unknown'}, Stage: ${growthStage || 'Unknown'}, Telemetry: ${JSON.stringify(reading || {})}).
Inspect leaf colour, yellowing/chlorosis, brown spots/lesions, leaf tip damage, visible disease symptoms, growth abnormalities, and possible nutrient deficiencies.
CRITICAL: Never claim a disease is confirmed based solely on visual symptoms — frame potential diseases as visual hypotheses with a realistic confidenceScore (0-100) and include an explicit uncertaintyDisclaimer.`,
            },
          ],
        },
        config: {
          systemInstruction: 'You are a rice plant pathology & CEA computer vision diagnostic specialist. Return accurate JSON adhering strictly to the schema.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              healthStatus: { type: Type.STRING, description: 'Healthy | Mild Stress | Moderate Concern | Critical Attention' },
              leafColorAssessment: { type: Type.STRING },
              yellowingObserved: { type: Type.BOOLEAN },
              brownSpotsObserved: { type: Type.BOOLEAN },
              leafDamageObserved: { type: Type.BOOLEAN },
              potentialDisease: { type: Type.STRING },
              possibleNutrientDeficiencies: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              confidenceScore: { type: Type.NUMBER },
              summary: { type: Type.STRING },
              nextSteps: { type: Type.STRING },
              uncertaintyDisclaimer: { type: Type.STRING },
            },
            required: [
              'healthStatus',
              'leafColorAssessment',
              'yellowingObserved',
              'brownSpotsObserved',
              'leafDamageObserved',
              'potentialDisease',
              'possibleNutrientDeficiencies',
              'confidenceScore',
              'summary',
              'nextSteps',
              'uncertaintyDisclaimer',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to analyze crop image';
      console.error('Gemini /api/ai/analyze-crop error:', msg);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/ai/chat', async (req, res) => {
    try {
      const ai = getGeminiClient();
      const { message, history, context } = req.body;
      if (!message || typeof message !== 'string') {
        res.status(400).json({ error: 'message is required.' });
        return;
      }

      const historyText = Array.isArray(history)
        ? history.slice(-8).map((m: { role: string; text: string }) => `${m.role}: ${m.text}`).join('\n')
        : '';

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `CHAMBER TELEMETRY & CONTEXT:\n${JSON.stringify(context || {})}\n\nRECENT CONVERSATION:\n${historyText}\n\nOPERATOR QUESTION:\n${message}`,
        config: {
          systemInstruction: `You are SkyRice AI, an intelligent controlled-environment rice cultivation assistant.
Rules:
1. Always distinguish clearly between Measured Data (from sensors), Predictions, and Recommendations.
2. Never claim you can directly execute safety-critical hardware changes without operator approval.
3. Ground your advice in the rice variety, current growth stage, and active environmental targets provided in the context.
4. Keep answers clear, structured, and scientifically rigorous.`,
        },
      });

      res.json({ reply: response.text ?? '' });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'SkyRice AI chat request failed';
      console.error('Gemini /api/ai/chat error:', msg);
      res.status(500).json({ error: msg });
    }
  });

  // ---------------- Vite / Static Serving ----------------
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SkyRice CEA server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SkyRice server:', err);
  process.exit(1);
});
