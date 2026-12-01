-- Seller numbers belong to external sellers, regardless of registration provider.
-- A non-cycling sequence prevents concurrent automatic allocations colliding.
CREATE SEQUENCE public.seller_number_sequence AS bigint MINVALUE 10000000 MAXVALUE 99999999 START WITH 10000000 NO CYCLE;
--> statement-breakpoint
REVOKE ALL ON SEQUENCE public.seller_number_sequence FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.assign_profile_seller_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE eligible boolean; candidate text;
BEGIN
  SELECT u.role = 'seller' AND NOT u.is_internal AND NOT u.is_super_admin
    INTO eligible FROM public.users u WHERE u.id = NEW.id;
  IF TG_OP = 'UPDATE' AND OLD.seller_number IS NOT NULL AND eligible THEN
    NEW.seller_number := OLD.seller_number;
  END IF;
  IF eligible AND NEW.seller_number IS NULL THEN
    LOOP
      candidate := nextval('public.seller_number_sequence'::regclass)::text;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.seller_number = candidate);
    END LOOP;
    NEW.seller_number := candidate;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.assign_profile_seller_number() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER assign_profile_seller_number BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.assign_profile_seller_number();
--> statement-breakpoint
CREATE FUNCTION public.assign_activated_seller_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.role = 'seller' AND NOT NEW.is_internal AND NOT NEW.is_super_admin THEN
    UPDATE public.profiles SET seller_number = seller_number, updated_at = now()
      WHERE id = NEW.id AND seller_number IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.assign_activated_seller_number() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER assign_activated_seller_number AFTER INSERT OR UPDATE OF role, is_internal, is_super_admin ON public.users
FOR EACH ROW EXECUTE FUNCTION public.assign_activated_seller_number();
--> statement-breakpoint
-- Preserve every existing number; repair only eligible sellers missing one.
UPDATE public.profiles p SET seller_number = p.seller_number, updated_at = now()
FROM public.users u WHERE p.id = u.id AND p.seller_number IS NULL
AND u.role = 'seller' AND NOT u.is_internal AND NOT u.is_super_admin;
