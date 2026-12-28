import type { Env } from '../env';

export interface Settings {
  school_name: string;
  pickup_point: string;
  service_day: string | null;
  close_at: string;
  timezone: string;
  peak_mode: number;
  peak_minutes: number;
  geo_mode: 'off' | 'soft' | 'strict';
  geo_radius_m: number;
  geo_delay_min: number;
  geo_max_acc_m: number;
  school_lat: number | null;
  school_lng: number | null;
  code_teacher: string;
  code_gate: string;
  code_admin: string;
  epoch_teacher: number;
  epoch_gate: number;
  epoch_admin: number;
  session_key: string;
  rev: number;
  roster_rev: number;
}

export const getSettings = (env: Env): Promise<Settings | null> => env.DB.prepare('SELECT * FROM settings WHERE id = 1').first<Settings>();
