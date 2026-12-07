-- Server-side face grouping: suggestions for the admin before tagging players (never shown to parents).
-- Face embeddings are biometric data. They stay server-side, are deleted with their photo or album
-- (ON DELETE CASCADE) and by the admin's "ลบข้อมูลใบหน้า" action, and are only created after an admin
-- records the consent basis for the album (fg_face_scans.basis_confirmed_at).
CREATE TABLE IF NOT EXISTS fg_face_scans (
 event_id uuid PRIMARY KEY REFERENCES fg_events(id) ON DELETE CASCADE,
 basis_confirmed_at timestamptz,
 basis_admin_id uuid REFERENCES fg_admins(id) ON DELETE SET NULL,
 model text,
 groups integer NOT NULL DEFAULT 0 CHECK(groups>=0),
 dirty boolean NOT NULL DEFAULT true,
 grouped_at timestamptz,
 lease_until timestamptz,
 error text,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fg_face_photos (
 media_id uuid PRIMARY KEY REFERENCES fg_media(id) ON DELETE CASCADE,
 state text NOT NULL CHECK(state IN ('done','failed','skipped')),
 faces integer NOT NULL DEFAULT 0 CHECK(faces>=0),
 attempts integer NOT NULL DEFAULT 1 CHECK(attempts>=1),
 processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fg_faces (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 media_id uuid NOT NULL REFERENCES fg_media(id) ON DELETE CASCADE,
 box_x real NOT NULL CHECK(box_x>=0 AND box_x<=1),
 box_y real NOT NULL CHECK(box_y>=0 AND box_y<=1),
 box_w real NOT NULL CHECK(box_w>0 AND box_w<=1),
 box_h real NOT NULL CHECK(box_h>0 AND box_h<=1),
 score real NOT NULL,
 size_px real NOT NULL,
 core boolean NOT NULL,
 embedding bytea NOT NULL CHECK(octet_length(embedding)=512),
 group_event uuid REFERENCES fg_events(id) ON DELETE SET NULL,
 person integer CHECK(person>0),
 cover boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fg_faces_media_idx ON fg_faces(media_id);
CREATE INDEX IF NOT EXISTS fg_faces_group_idx ON fg_faces(group_event,person) WHERE person IS NOT NULL;
