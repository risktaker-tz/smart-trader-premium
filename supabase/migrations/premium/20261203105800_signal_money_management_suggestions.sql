BEGIN;

ALTER TABLE public.signals
    DROP CONSTRAINT signals_progression_type_check,
    ADD CONSTRAINT signals_progression_type_check CHECK (
        progression_type IN ('none', 'martingale', 'add', 'percentage', 'compound_win', 'compound_loss')
    );

COMMIT;
