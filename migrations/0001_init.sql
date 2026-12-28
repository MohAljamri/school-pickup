CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  school_name TEXT NOT NULL,
  pickup_point TEXT NOT NULL,
  service_day TEXT,
  close_at TEXT NOT NULL DEFAULT '12:00',
  timezone TEXT NOT NULL DEFAULT 'Asia/Bahrain',
  peak_mode INTEGER NOT NULL DEFAULT 0,
  peak_minutes INTEGER NOT NULL DEFAULT 3,
  geo_mode TEXT NOT NULL DEFAULT 'off',
  geo_radius_m INTEGER NOT NULL DEFAULT 1000,
  geo_delay_min INTEGER NOT NULL DEFAULT 10,
  geo_max_acc_m INTEGER NOT NULL DEFAULT 150,
  school_lat REAL,
  school_lng REAL,
  code_teacher TEXT NOT NULL,
  code_gate TEXT NOT NULL,
  code_admin TEXT NOT NULL,
  epoch_teacher INTEGER NOT NULL DEFAULT 1,
  epoch_gate INTEGER NOT NULL DEFAULT 1,
  epoch_admin INTEGER NOT NULL DEFAULT 1,
  session_key TEXT NOT NULL
);

CREATE TABLE students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  norm TEXT NOT NULL,
  class_name TEXT NOT NULL
);
CREATE INDEX idx_students_class ON students (class_name);

CREATE TABLE staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL
);

CREATE TABLE requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  day TEXT NOT NULL,
  seq INTEGER NOT NULL,
  receiver_name TEXT NOT NULL,
  receiver_phone TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  point TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  visible_at INTEGER NOT NULL,
  released_at INTEGER,
  geo_status TEXT NOT NULL DEFAULT 'off',
  geo_distance_m INTEGER,
  geo_accuracy_m INTEGER,
  cancelled_at INTEGER,
  UNIQUE (day, seq)
);

CREATE TABLE request_students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  student_name TEXT NOT NULL,
  class_name TEXT NOT NULL,
  day TEXT NOT NULL,
  visible_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('new','hold','out','handed','cancelled')),
  note TEXT,
  out_at INTEGER,
  out_by TEXT,
  out_staff_id INTEGER,
  handed_at INTEGER,
  handed_by TEXT,
  manual_by TEXT
);
CREATE INDEX idx_rs_day_status ON request_students (day, status, class_name, visible_at);
CREATE INDEX idx_rs_day_class ON request_students (day, class_name);
CREATE INDEX idx_rs_request ON request_students (request_id);
CREATE UNIQUE INDEX uq_rs_open ON request_students (student_id, day) WHERE status IN ('new','hold','out');

CREATE TABLE rate (
  bucket TEXT NOT NULL,
  who TEXT NOT NULL,
  win INTEGER NOT NULL,
  hits INTEGER NOT NULL,
  PRIMARY KEY (bucket, who, win)
);
