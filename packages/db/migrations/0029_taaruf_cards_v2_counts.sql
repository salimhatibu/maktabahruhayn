-- Ta'aruf Cards second edition: For Him now has 84 cards and For Her 83
-- (167 in all). Only the count phrases in the three products' subtitles and
-- descriptions change; anything else written in the admin is left alone.
UPDATE product
   SET subtitle = replace(replace(replace(replace(subtitle,
         '66 questions', '84 questions'), '68 questions', '83 questions'), '134 questions', '167 questions'), '66 question', '84 question'),
       description_html = replace(replace(replace(replace(replace(replace(description_html,
         '66 question cards', '84 question cards'), '68 question cards', '83 question cards'),
         '66 questions for him', '84 questions for him'), '68 for her', '83 for her'),
         '134 questions', '167 questions'), '66 questions', '84 questions'),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE id IN ('prd_taaruf-cards-for-him', 'prd_taaruf-cards-for-her', 'prd_taaruf-cards-bundle');
