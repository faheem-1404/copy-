-- Trigger-only guard function: clients must not be able to invoke it as an RPC.
REVOKE ALL ON FUNCTION public.guard_ai_handoff_resume()
  FROM PUBLIC, anon, authenticated, service_role;
