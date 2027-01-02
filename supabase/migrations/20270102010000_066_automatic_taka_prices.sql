/*
  # 066: Automatic Taka prices

  Every paid course now has a Taka price without anyone typing one in: its AUD price times the
  exchange rate, rounded to the nearest ৳10. A course's own Taka price (courses.price_bdt), when
  set, still wins.

  The rate lives in site_settings:
    bd_rate            the rate prices use (2 decimals); kept up to date by the bd-exchange-rate
                       function (daily market rate, plus any % added) or set by an admin (fixed)
    bd_rate_mode       'auto' (default) or 'fixed'
    bd_rate_fixed      the admin's fixed rate, in fixed mode
    bd_rate_markup     % added on top of the market rate (e.g. to cover wallet fees), default 0
    bd_rate_auto       the latest market rate, and bd_rate_auto_date when it was fetched

  1. course_taka_price(): one place that works out a course's Taka price. The website uses the
     same rule, so the amount a student is asked to send always matches.
  2. submit_manual_payment() now uses it, so courses without their own Taka price can be paid.

  Safe to run more than once.
*/

INSERT INTO site_settings (key, value) VALUES
  ('bd_rate', NULL), ('bd_rate_mode', 'auto'), ('bd_rate_fixed', NULL),
  ('bd_rate_markup', '0'), ('bd_rate_auto', NULL), ('bd_rate_auto_date', NULL)
ON CONFLICT (key) DO NOTHING;

-- 1. A course's Taka price -------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.course_taka_price(p_course uuid)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_course courses%ROWTYPE;
  v_aud    numeric;
  v_rate   numeric;
BEGIN
  SELECT * INTO v_course FROM courses WHERE id = p_course;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_course.price_bdt IS NOT NULL AND v_course.price_bdt > 0 THEN RETURN v_course.price_bdt; END IF;

  v_aud := COALESCE(NULLIF(v_course.price_amount, 0), v_course.price, 0);
  IF COALESCE(v_course.is_free, false) OR v_aud <= 0 THEN RETURN NULL; END IF;

  BEGIN
    SELECT round(NULLIF(btrim(value), '')::numeric, 2) INTO v_rate FROM site_settings WHERE key = 'bd_rate';
  EXCEPTION WHEN invalid_text_representation THEN
    v_rate := NULL;
  END;
  IF v_rate IS NULL OR v_rate <= 0 THEN RETURN NULL; END IF;

  -- Nearest ৳10. The website works this out the same way.
  RETURN round(round(v_aud, 2) * v_rate / 10) * 10;
END;
$$;
GRANT EXECUTE ON FUNCTION public.course_taka_price(uuid) TO anon, authenticated;

-- 2. Payments use it ---------------------------------------------------------------------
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
  v_taka   numeric;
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
  v_taka := course_taka_price(p_course);
  IF v_taka IS NULL THEN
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
  v_amount := round(v_taka * (100 - v_pct) / 100.0);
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

NOTIFY pgrst, 'reload schema';
