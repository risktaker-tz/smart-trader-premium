-- Remove the retired optional APD intelligence release controls.
-- The core Auto Pattern Detector settings and trading logic are untouched.
delete from public.app_settings
where key in (
    'apd_si_v2_enabled',
    'apd_si_v2_research_cohort',
    'apd_si_v2_influence_cohort'
);
