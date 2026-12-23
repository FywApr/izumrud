-- B8: срок и аудитор назначения проверки неизменяемы после создания (назначение только закрывается).
CREATE OR REPLACE FUNCTION "checklist_assignment_guard"() RETURNS trigger AS $$
DECLARE t_org uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'checklist assignments are closed, not deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT "organization_id" INTO t_org FROM "checklist_templates" WHERE "id" = NEW."template_id";
    IF t_org IS NOT NULL AND t_org <> NEW."organization_id" THEN
      RAISE EXCEPTION 'assignment organization differs from template organization' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."template_id" <> OLD."template_id" OR NEW."target_type" <> OLD."target_type"
     OR NEW."organization_id" <> OLD."organization_id"
     OR NEW."branch_id" IS DISTINCT FROM OLD."branch_id" OR NEW."role_id" IS DISTINCT FROM OLD."role_id"
     OR NEW."user_id" IS DISTINCT FROM OLD."user_id"
     OR NEW."due_on" IS DISTINCT FROM OLD."due_on"
     OR NEW."auditor_user_id" IS DISTINCT FROM OLD."auditor_user_id"
     OR OLD."revoked_at" IS NOT NULL THEN
    RAISE EXCEPTION 'checklist assignment may only be closed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
