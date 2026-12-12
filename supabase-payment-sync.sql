-- MY OFFLINE PAYMENT APP: atomic merge/sync for each authenticated user.
-- Requires public.user_payment_data(user_id uuid, payload jsonb, updated_at timestamptz)

ALTER TABLE public.user_payment_data ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can read own payment data" ON public.user_payment_data;
DROP POLICY IF EXISTS "Users can insert own payment data" ON public.user_payment_data;
DROP POLICY IF EXISTS "Users can update own payment data" ON public.user_payment_data;

CREATE POLICY "Users can read own payment data"
ON public.user_payment_data FOR SELECT TO authenticated
USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own payment data"
ON public.user_payment_data FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own payment data"
ON public.user_payment_data FOR UPDATE TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE ON public.user_payment_data TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_payment_data(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_current jsonb;
  v_current_records jsonb;
  v_incoming_records jsonb;
  v_current_overrides jsonb;
  v_incoming_overrides jsonb;
  v_current_override_times jsonb;
  v_incoming_override_times jsonb;
  v_records jsonb := '{}'::jsonb;
  v_overrides jsonb := '{}'::jsonb;
  v_override_times jsonb := '{}'::jsonb;
  v_history jsonb := '[]'::jsonb;
  v_item record;
  v_old jsonb;
  v_old_time timestamptz;
  v_new_time timestamptz;
  v_entry record;
  v_exists boolean;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Invalid payment payload';
  END IF;

  INSERT INTO public.user_payment_data(user_id, payload, updated_at)
  VALUES (v_uid, '{}'::jsonb, now())
  ON CONFLICT (user_id) DO NOTHING;

  SELECT payload INTO v_current
  FROM public.user_payment_data
  WHERE user_id = v_uid
  FOR UPDATE;

  v_current := COALESCE(v_current, '{}'::jsonb);
  v_current_records := COALESCE(v_current->'records', '{}'::jsonb);
  v_incoming_records := COALESCE(p_payload->'records', '{}'::jsonb);

  -- Merge individual calendar days by record updatedAt, preventing an older
  -- device snapshot from overwriting a newer edit for the same date.
  FOR v_item IN SELECT key, value FROM jsonb_each(v_current_records || '{}'::jsonb)
  LOOP
    v_records := v_records || jsonb_build_object(v_item.key, v_item.value);
  END LOOP;
  FOR v_item IN SELECT key, value FROM jsonb_each(v_incoming_records)
  LOOP
    v_old := v_records->v_item.key;
    IF v_old IS NULL THEN
      v_records := v_records || jsonb_build_object(v_item.key, v_item.value);
    ELSE
      BEGIN v_old_time := NULLIF(v_old->>'updatedAt','')::timestamptz;
      EXCEPTION WHEN others THEN v_old_time := NULL; END;
      BEGIN v_new_time := NULLIF(v_item.value->>'updatedAt','')::timestamptz;
      EXCEPTION WHEN others THEN v_new_time := NULL; END;
      IF v_new_time IS NOT NULL AND (v_old_time IS NULL OR v_new_time >= v_old_time) THEN
        v_records := v_records || jsonb_build_object(v_item.key, v_item.value);
      END IF;
    END IF;
  END LOOP;

  v_current_overrides := COALESCE(v_current->'overrides', '{}'::jsonb);
  v_incoming_overrides := COALESCE(p_payload->'overrides', '{}'::jsonb);
  v_current_override_times := COALESCE(v_current->'overrideUpdatedAt', '{}'::jsonb);
  v_incoming_override_times := COALESCE(p_payload->'overrideUpdatedAt', '{}'::jsonb);
  v_overrides := v_current_overrides;
  v_override_times := v_current_override_times;

  FOR v_item IN SELECT key, value FROM jsonb_each(v_incoming_overrides)
  LOOP
    BEGIN v_old_time := NULLIF(v_current_override_times->>v_item.key,'')::timestamptz;
    EXCEPTION WHEN others THEN v_old_time := NULL; END;
    BEGIN v_new_time := NULLIF(v_incoming_override_times->>v_item.key,'')::timestamptz;
    EXCEPTION WHEN others THEN v_new_time := NULL; END;
    IF NOT (v_current_overrides ? v_item.key)
       OR (v_new_time IS NOT NULL AND (v_old_time IS NULL OR v_new_time >= v_old_time)) THEN
      v_overrides := v_overrides || jsonb_build_object(v_item.key, v_item.value);
      IF v_new_time IS NOT NULL THEN
        v_override_times := v_override_times || jsonb_build_object(v_item.key, v_new_time);
      END IF;
    END IF;
  END LOOP;

  -- An explicit removal of an override is represented by a newer day record
  -- mutation; the client clears the override locally. Remove stale override
  -- only when incoming override metadata contains a newer tombstone marker.
  FOR v_item IN SELECT key, value FROM jsonb_each(v_incoming_override_times)
  LOOP
    IF NOT (v_incoming_overrides ? v_item.key) THEN
      BEGIN v_old_time := NULLIF(v_current_override_times->>v_item.key,'')::timestamptz;
      EXCEPTION WHEN others THEN v_old_time := NULL; END;
      BEGIN v_new_time := NULLIF(v_item.value #>> '{}','')::timestamptz;
      EXCEPTION WHEN others THEN v_new_time := NULL; END;
      IF v_new_time IS NOT NULL AND (v_old_time IS NULL OR v_new_time > v_old_time) THEN
        v_overrides := v_overrides - v_item.key;
        v_override_times := v_override_times || jsonb_build_object(v_item.key, v_new_time);
      END IF;
    END IF;
  END LOOP;

  -- Merge audit history by stable id; legacy entries are deduplicated by content.
  v_history := COALESCE(v_current->'history', '[]'::jsonb);
  FOR v_entry IN SELECT value FROM jsonb_array_elements(COALESCE(p_payload->'history','[]'::jsonb)) AS incoming(value)
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_history) AS hist(value)
      WHERE (hist.value->>'id' IS NOT NULL AND hist.value->>'id' = v_entry.value->>'id')
         OR (hist.value->>'id' IS NULL AND v_entry.value->>'id' IS NULL
             AND hist.value->>'date' = v_entry.value->>'date'
             AND hist.value->>'description' = v_entry.value->>'description'
             AND hist.value->>'createdAt' = v_entry.value->>'createdAt')
    ) INTO v_exists;
    IF NOT v_exists THEN
      v_history := v_history || jsonb_build_array(v_entry.value);
    END IF;
  END LOOP;

  SELECT COALESCE(jsonb_agg(item ORDER BY item->>'createdAt' DESC), '[]'::jsonb)
  INTO v_history
  FROM (
    SELECT value AS item
    FROM jsonb_array_elements(v_history)
    ORDER BY value->>'createdAt' DESC
    LIMIT 500
  ) q;

  v_result := jsonb_build_object(
    'year', COALESCE(p_payload->'year', v_current->'year', to_jsonb(EXTRACT(YEAR FROM now())::integer)),
    'records', v_records,
    'overrides', v_overrides,
    'overrideUpdatedAt', v_override_times,
    'history', v_history
  );

  UPDATE public.user_payment_data
  SET payload = v_result, updated_at = now()
  WHERE user_id = v_uid;

  RETURN jsonb_build_object('payload', v_result, 'updated_at', now());
END;
$$;

REVOKE ALL ON FUNCTION public.sync_payment_data(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_payment_data(jsonb) TO authenticated;
