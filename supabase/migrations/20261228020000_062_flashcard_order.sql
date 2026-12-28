/*
  # 062: Flashcard order

  The app has always read and saved flashcards with an `order_index`, but no migration created the
  column, so on the live database every flashcard read failed ("column flashcards.order_index does
  not exist") and saving failed too. This adds the column and numbers existing cards per lesson in
  the order they were made. Safe to run more than once.
*/
ALTER TABLE flashcards ADD COLUMN IF NOT EXISTS order_index integer NOT NULL DEFAULT 0;

-- Existing cards: 0, 1, 2… within each lesson, oldest first (only where nothing is numbered yet)
UPDATE flashcards f
SET order_index = s.rn
FROM (
  SELECT id, (row_number() OVER (PARTITION BY lesson_id ORDER BY created_at, id) - 1)::integer AS rn
  FROM flashcards
) s
WHERE f.id = s.id
  AND NOT EXISTS (SELECT 1 FROM flashcards g WHERE g.lesson_id IS NOT DISTINCT FROM f.lesson_id AND g.order_index <> 0);

CREATE INDEX IF NOT EXISTS flashcards_lesson_order_idx ON flashcards (lesson_id, order_index);

NOTIFY pgrst, 'reload schema';
