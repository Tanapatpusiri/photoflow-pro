export const PLAYER_CONSENT_JOIN=`CROSS JOIN LATERAL (
      SELECT COALESCE(bool_or(pr.revoked_at IS NULL AND pr.scope='private_gallery' AND pr.reviewed_at IS NOT NULL),false) AS approved,
       COALESCE(bool_or(pr.revoked_at IS NOT NULL),false) AS withdrawn
      FROM fg_privacy_records pr WHERE pr.player_id=p.id AND pr.event_id=p.event_id
     ) consent`;
export const VISIBLE_PLAYER_SQL="p.visible=true AND (NOT consent.withdrawn OR consent.approved)";
// Parents see a child (name and profile circle) only once a photo or video tagged with them is
// published in this album. Children joined to an album by tagging but not published stay hidden.
export const PLAYER_HAS_PUBLISHED_SQL=`EXISTS(SELECT 1 FROM fg_media_players pmp JOIN fg_media pm ON pm.id=pmp.media_id
       WHERE pmp.player_id=p.id AND pm.event_id=p.event_id AND pm.status='published' AND pm.publish_allowed=true AND pm.metadata_reviewed=true)`;
