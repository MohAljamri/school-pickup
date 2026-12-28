import type { Settings } from '../store/settings';
import { localDay, localHM } from './time';

/** مفتوحة فقط في يوم تفعيلها وقبل وقت الإغلاق */
export function isOpen(s: Settings, now: number): boolean {
  return s.service_day === localDay(now, s.timezone) && localHM(now, s.timezone) < s.close_at;
}

export interface Position {
  lat: number;
  lng: number;
  acc: number;
  age: number;
}

export interface Geo {
  status: 'off' | 'inside' | 'outside' | 'weak' | 'none' | 'unset';
  distance: number | null;
  accuracy: number | null;
  delayMin: number;
  reject: boolean;
}

function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function evaluateGeo(s: Settings, pos: unknown): Geo {
  const out: Geo = { status: 'off', distance: null, accuracy: null, delayMin: 0, reject: false };
  if (s.geo_mode === 'off') return out;
  const p = (pos ?? {}) as Partial<Position>;
  if (!num(p.lat) || !num(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) {
    out.status = 'none';
  } else {
    out.accuracy = num(p.acc) ? Math.round(p.acc) : null;
    if (out.accuracy === null || out.accuracy > s.geo_max_acc_m || !num(p.age) || p.age > 60 || p.age < -5) out.status = 'weak';
    else if (s.school_lat === null || s.school_lng === null) out.status = 'unset';
    else {
      out.distance = distanceM(p.lat, p.lng, s.school_lat, s.school_lng);
      out.status = out.distance <= s.geo_radius_m ? 'inside' : 'outside';
    }
  }
  if (out.status === 'inside' || out.status === 'unset') return out;
  if (s.geo_mode === 'strict') out.reject = true;
  else out.delayMin = s.geo_delay_min;
  return out;
}
