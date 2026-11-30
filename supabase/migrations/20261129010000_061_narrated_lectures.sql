/*
  # 061: Narrated lectures (voice over the live board)

  A cheaper kind of lecture: an ElevenLabs voice reads the script while the live board
  shows the code, its output and the key points, timed to the voice. No presenter video.

  - lecture_videos.narration: the recording of a narrated part
      { path, duration, voice_id, model, word_times }
    word_times holds the time (seconds) each word of the script is spoken, so the board
    appears exactly when the words are said.
  - The course-videos bucket also accepts MP3 audio (where it limits file types).

  copy_course copies whole lecture rows, so narrations are copied with their course.
*/

ALTER TABLE lecture_videos ADD COLUMN IF NOT EXISTS narration jsonb;

UPDATE storage.buckets
SET allowed_mime_types = (
  SELECT array_agg(DISTINCT t ORDER BY t)
  FROM unnest(allowed_mime_types || ARRAY['audio/mpeg', 'audio/mp3']) AS t
)
WHERE id = 'course-videos'
  AND allowed_mime_types IS NOT NULL
  AND NOT ('audio/mpeg' = ANY (allowed_mime_types));
