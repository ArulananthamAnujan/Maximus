/*
  # 065: Bangladesh payments (bKash, Nagad, Rocket), checked by staff

  Students in Bangladesh pay a course's Taka price by sending money to the school's bKash,
  Nagad or Rocket number, then type in the transaction ID. An admin or co-admin checks the
  payment in their wallet app and approves it, which enrols the student exactly like a card
  payment (course_enrollments + enrollments + a payments row in BDT). Rejected payments keep the
  reason so the student can fix it and send again.

  1. courses.price_bdt: the course's own Taka price (NULL = not sold in Taka).
  2. site_settings keys for the numbers: bd_<method>_number, bd_<method>_type
     ('personal' = Send Money, 'merchant' = Make Payment), bd_payment_note.
     A method is offered only while its number is set.
  3. payments.payment_method and payments.reference, so a payment says how it was paid.
  4. manual_payments: one row per submission. Students read their own; admins and co-admins
     read all. Nobody writes to it directly: only through the two functions below.
  5. submit_manual_payment(): the student's submission. The amount is worked out here from the
     course's Taka price and any promo code, never taken from the browser.
  6. review_manual_payment(): approve (enrol) or reject (with a reason). Admins and co-admins.

  Teacher earnings are not recorded for Taka payments: earnings and payouts are kept in AUD.

  Safe to run more than once.
*/

-- 1. Taka price ----------------------------------------------------------------
ALTER TABLE courses ADD COLUMN IF NOT EXISTS price_bdt numeric(12,2);
ALTER TABLE courses DROP CONSTRAINT IF EXISTS courses_price_bdt_positive;
ALTER TABLE courses ADD CONSTRAINT courses_price_bdt_positive CHECK (price_bdt IS NULL OR price_bdt > 0);

-- 2. Settings --------------------------------------------------------------------
INSERT INTO site_settings (key, value) VALUES
  ('bd_bkash_number', NULL), ('bd_bkash_type', 'personal'),
  ('bd_nagad_number', NULL), ('bd_nagad_type', 'personal'),
  ('bd_rocket_number', NULL), ('bd_rocket_type', 'personal'),
  ('bd_payment_note', NULL)
ON CONFLICT (key) DO NOTHING;

-- 3. How a payment was made ----------------------------------------------------
ALTER TABLE payments ADD COLUMN IF NOT EXISTS payment_method text;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reference text;

-- 4. Submissions ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS manual_payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  course_id        uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  method           text NOT NULL CHECK (method IN ('bkash', 'nagad', 'rocket')),
  amount           numeric(12,2) NOT NULL CHECK (amount > 0),
  currency         text NOT NULL DEFAULT 'BDT',
  promo_code       text,
  discount_percent integer NOT NULL DEFAULT 0,
  sender_number    text NOT NULL,
  transaction_id   text NOT NULL,
  pay_to_number    text,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  review_note      text,
  reviewed_by      uuid REFERENCES profiles(id) ON DELETE SET NULL,
  reviewed_at      timestamptz,
  payment_id       uuid REFERENCES payments(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- A transaction ID can pay for one thing only (a rejected one may be sent again)
CREATE UNIQUE INDEX IF NOT EXISTS manual_payments_trx_uidx
  ON manual_payments (method, upper(transaction_id)) WHERE status <> 'rejected';
-- One payment waiting at a time per student and course
CREATE UNIQUE INDEX IF NOT EXISTS manual_payments_one_pending_uidx
  ON manual_payments (user_id, course_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS manual_payments_status_idx ON manual_payments (status, created_at DESC);
CREATE INDEX IF NOT EXISTS manual_payments_user_idx ON manual_payments (user_id, course_id);

ALTER TABLE manual_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Students see their own payments; staff see all" ON manual_payments;
CREATE POLICY "Students see their own payments; staff see all"
  ON manual_payments FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR get_my_role() IN ('admin', 'co_admin'));
-- No INSERT, UPDATE or DELETE policies: changes go through the functions below.

-- 5. Student submits a payment ------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_manual_payment(
  p_course uuid, p_method text, p_sender text, p_trx text, p_promo text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_course courses%ROWTYPE;
  v_number text;
  v_sender text := regexp_replace(COALESCE(p_sender, ''), '\D', '', 'g');
  v_trx    text := upper(regexp_replace(COALESCE(p_trx, ''), '\s', '', 'g'));
  v_promo  text := NULLIF(upper(btrim(COALESCE(p_promo, ''))), '');
  v_pct    integer := 0;
  v_amount numeric(12,2);
  v_id     uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Please sign in first.'; END IF;
  IF COALESCE(get_my_role(), '') <> 'student' THEN
    RAISE EXCEPTION 'Only student accounts can buy courses.';
  END IF;
  IF p_method NOT IN ('bkash', 'nagad', 'rocket') THEN RAISE EXCEPTION 'Choose bKash, Nagad or Rocket.'; END IF;

  SELECT * INTO v_course FROM courses WHERE id = p_course;
  IF NOT FOUND OR NOT COALESCE(v_course.is_published, false) OR COALESCE(v_course.is_archived, false) THEN
    RAISE EXCEPTION 'This course is not open for enrolment.';
  END IF;
  IF v_course.price_bdt IS NULL THEN
    RAISE EXCEPTION 'This course cannot be paid for in Taka yet.';
  END IF;

  SELECT NULLIF(btrim(value), '') INTO v_number FROM site_settings WHERE key = 'bd_' || p_method || '_number';
  IF v_number IS NULL THEN RAISE EXCEPTION 'That payment method is not available right now.'; END IF;

  IF EXISTS (SELECT 1 FROM course_enrollments
             WHERE user_id = v_uid AND course_id = p_course AND payment_status IN ('completed', 'not_required')) THEN
    RAISE EXCEPTION 'You are already enrolled in this course.';
  END IF;
  IF EXISTS (SELECT 1 FROM manual_payments WHERE user_id = v_uid AND course_id = p_course AND status = 'pending') THEN
    RAISE EXCEPTION 'You have already sent a payment for this course. We are checking it.';
  END IF;

  -- Bangladeshi mobile numbers: 01XXXXXXXXX (an 880 country code is dropped).
  -- Rocket account numbers have one extra check digit.
  IF v_sender LIKE '880%' THEN v_sender := substr(v_sender, 3); END IF;
  IF NOT (v_sender ~ '^01[3-9][0-9]{8}$' OR (p_method = 'rocket' AND v_sender ~ '^01[3-9][0-9]{9}$')) THEN
    RAISE EXCEPTION 'Enter the mobile number you paid from, like 01712345678.';
  END IF;
  IF v_trx !~ '^[A-Z0-9]{6,20}$' THEN
    RAISE EXCEPTION 'Enter the transaction ID from your payment message (letters and numbers only).';
  END IF;

  IF v_promo IS NOT NULL THEN
    v_pct := validate_promo_code(v_promo, p_course);
    IF v_pct IS NULL THEN RAISE EXCEPTION 'That promo code cannot be used.'; END IF;
  END IF;
  v_amount := round(v_course.price_bdt * (100 - v_pct) / 100.0);
  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'This code makes the course free. Use it with the Buy button instead.';
  END IF;

  BEGIN
    INSERT INTO manual_payments (user_id, course_id, method, amount, promo_code, discount_percent,
                                 sender_number, transaction_id, pay_to_number)
    VALUES (v_uid, p_course, p_method, v_amount, v_promo, v_pct, v_sender, v_trx, v_number)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'That transaction ID has already been used. Check it and try again.';
  END;
  RETURN v_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.submit_manual_payment(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_manual_payment(uuid, text, text, text, text) TO authenticated;

-- 6. Staff approve or reject ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.review_manual_payment(p_id uuid, p_approve boolean, p_note text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mp      manual_payments%ROWTYPE;
  v_ref     text;
  v_enrol   uuid;
  v_payment uuid;
  v_note    text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF COALESCE(get_my_role(), '') NOT IN ('admin', 'co_admin') THEN RAISE EXCEPTION 'Not allowed'; END IF;

  SELECT * INTO v_mp FROM manual_payments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found.'; END IF;
  IF v_mp.status <> 'pending' THEN RAISE EXCEPTION 'This payment has already been checked.'; END IF;

  IF NOT COALESCE(p_approve, false) THEN
    IF v_note IS NULL THEN RAISE EXCEPTION 'Say why it was not accepted, so the student knows what to fix.'; END IF;
    UPDATE manual_payments
       SET status = 'rejected', review_note = left(v_note, 500), reviewed_by = auth.uid(), reviewed_at = now()
     WHERE id = p_id;
    RETURN 'rejected';
  END IF;

  v_ref := v_mp.method || ':' || v_mp.transaction_id;

  INSERT INTO course_enrollments (user_id, course_id, enrollment_type, payment_status, payment_id, amount_paid, currency)
  VALUES (v_mp.user_id, v_mp.course_id, 'paid', 'completed', v_ref, v_mp.amount, 'BDT')
  ON CONFLICT (user_id, course_id) DO UPDATE SET
    enrollment_type = 'paid',
    payment_status  = 'completed',
    payment_id      = EXCLUDED.payment_id,
    amount_paid     = EXCLUDED.amount_paid,
    currency        = EXCLUDED.currency   -- progress and enrolled_at are kept
  RETURNING id INTO v_enrol;

  INSERT INTO enrollments (student_id, course_id)
  VALUES (v_mp.user_id, v_mp.course_id)
  ON CONFLICT (student_id, course_id) DO NOTHING;

  INSERT INTO payments (user_id, course_id, enrollment_id, amount, currency, status, payment_method, reference, stripe_session_id, stripe_payment_id)
  VALUES (v_mp.user_id, v_mp.course_id, v_enrol, v_mp.amount, 'BDT', 'completed', v_mp.method, v_mp.transaction_id, NULL, NULL)
  RETURNING id INTO v_payment;

  IF v_mp.promo_code IS NOT NULL THEN
    UPDATE promo_codes SET usage_count = usage_count + 1 WHERE code = v_mp.promo_code;
  END IF;

  UPDATE manual_payments
     SET status = 'approved', review_note = v_note, reviewed_by = auth.uid(), reviewed_at = now(), payment_id = v_payment
   WHERE id = p_id;
  RETURN 'approved';
END;
$$;
REVOKE EXECUTE ON FUNCTION public.review_manual_payment(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_manual_payment(uuid, boolean, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
