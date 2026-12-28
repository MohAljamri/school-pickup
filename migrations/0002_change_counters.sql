-- عدّادا تغيير: تسأل الصفحات «هل تغيّر شيء؟» قبل قراءة القوائم، ويحتفظ البحث بقائمة الطلبة في الذاكرة
ALTER TABLE settings ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE settings ADD COLUMN roster_rev INTEGER NOT NULL DEFAULT 0;

-- لكل صف عدّاده: وقت الذروة يتغير شيء في المدرسة كل ثوانٍ، لا في الصف الواحد
CREATE TABLE class_rev (class_name TEXT PRIMARY KEY, rev INTEGER NOT NULL);

CREATE TRIGGER rs_added AFTER INSERT ON request_students BEGIN UPDATE settings SET rev = rev + 1; INSERT INTO class_rev (class_name, rev) VALUES (NEW.class_name, 1) ON CONFLICT (class_name) DO UPDATE SET rev = rev + 1; END;
CREATE TRIGGER rs_changed AFTER UPDATE ON request_students BEGIN UPDATE settings SET rev = rev + 1; INSERT INTO class_rev (class_name, rev) VALUES (NEW.class_name, 1) ON CONFLICT (class_name) DO UPDATE SET rev = rev + 1; END;
CREATE TRIGGER rs_removed AFTER DELETE ON request_students BEGIN UPDATE settings SET rev = rev + 1; INSERT INTO class_rev (class_name, rev) VALUES (OLD.class_name, 1) ON CONFLICT (class_name) DO UPDATE SET rev = rev + 1; END;

CREATE TRIGGER students_added AFTER INSERT ON students BEGIN UPDATE settings SET roster_rev = roster_rev + 1; END;
CREATE TRIGGER students_changed AFTER UPDATE ON students BEGIN UPDATE settings SET roster_rev = roster_rev + 1; END;
CREATE TRIGGER students_removed AFTER DELETE ON students BEGIN UPDATE settings SET roster_rev = roster_rev + 1; END;
