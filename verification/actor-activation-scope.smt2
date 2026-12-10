; Abstract scoped activation identity; no authentication or allocator proof.
(set-logic QF_LIA)
(declare-const actor Int)
(declare-const foreign Int)
(declare-const generation Int)
(declare-const prior Int)
(declare-const attempt Int)
(declare-const oldAttempt Int)
(define-fun grant ((a Int) (g Int) (s Int)) Bool
 (and (= a actor) (= g generation) (= s attempt)))
(define-fun omitActor ((a Int) (g Int) (s Int)) Bool
 (and (= g generation) (= s attempt)))
(define-fun omitGeneration ((a Int) (g Int) (s Int)) Bool
 (and (= a actor) (= s attempt)))
(define-fun omitAttempt ((a Int) (g Int) (s Int)) Bool
 (and (= a actor) (= g generation)))
(assert (and (distinct actor foreign) (< prior generation) (< oldAttempt attempt)))
(push) (assert (grant foreign generation attempt)) (check-sat) (pop)
(push) (assert (grant actor prior attempt)) (check-sat) (pop)
(push) (assert (grant actor generation oldAttempt)) (check-sat) (pop)
(push) (assert (grant actor generation attempt)) (check-sat) (pop)
(push) (assert (omitActor foreign generation attempt)) (check-sat) (pop)
(push) (assert (omitGeneration actor prior attempt)) (check-sat) (pop)
(push) (assert (omitAttempt actor generation oldAttempt)) (check-sat) (pop)
