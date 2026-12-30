; Symbolic integer credit conservation for two actors, atomic transitions.
(set-logic QF_LIA)
(declare-const a Int)
(declare-const b Int)
(declare-const g Int)
(declare-const A Int)
(declare-const B Int)
(declare-const G Int)
(declare-const n Int)
(declare-const live Int)
(define-fun inv ((x Int) (y Int) (z Int)) Bool
 (and (<= 0 x) (<= x A) (<= 0 y) (<= y B) (<= 0 z) (<= z G) (= z (+ x y))))
(assert (and (inv a b g) (> n 0) (<= 0 live) (<= live a)))
; Reservation preserves bounds and conservation.
(push) (assert (<= (+ a n) A)) (assert (<= (+ g n) G)) (assert (not (inv (+ a n) b (+ g n)))) (check-sat) (pop)
; Refund of a released reservation preserves bounds and conservation.
(push) (assert (<= n (- a live))) (assert (not (inv (- a n) b (- g n)))) (check-sat) (pop)
; Refunding a released reservation cannot leave live bytes unfunded.
(push) (assert (<= n (- a live))) (assert (> live (- a n))) (check-sat) (pop)
; Reservation failure is an identity transition.
(push) (assert (or (> (+ a n) A) (> (+ g n) G))) (assert (not (inv a b g))) (check-sat) (pop)
; Mutant: missing global capacity guard.
(push) (assert (<= (+ a n) A)) (assert (not (inv (+ a n) b (+ g n)))) (check-sat) (pop)
; Mutant: refund while owned bytes remain live.
(push) (assert (<= n a)) (assert (> live (- a n))) (check-sat) (pop)
; Mutant: double global refund.
(push) (assert (<= n (- a live))) (assert (not (inv (- a n) b (- g (* 2 n))))) (check-sat) (pop)
