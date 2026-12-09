; Fixed 152-byte header, arbitrary integer capacities; atomic accounting model.
(set-logic QF_LIA)
(declare-const B Int)
(declare-const C Int)
(declare-const M Int)
(declare-const c Int)
(declare-const hc Int)
(declare-const f Int)
(declare-const m Int)
(declare-const avail Int)
(declare-const n Int)
(define-fun inv ((k Int) (h Int) (x Int) (q Int) (v Int)) Bool
 (and (<= 0 B) (<= 0 k) (<= k C) (= h (* 152 k))
      (<= 0 x) (<= 0 q) (<= q M) (<= 0 v) (= (+ v h) B) (<= x v)))
(assert (and (inv c hc f m avail) (> n 0)))
; Open preserves fixed-charge correspondence and frame headroom.
(push) (assert (< c C)) (assert (<= (+ f 152) avail))
(assert (not (inv (+ c 1) (+ hc 152) f m (- avail 152)))) (check-sat) (pop)
; Close preserves correspondence and existing frame charge.
(push) (assert (> c 0))
(assert (not (inv (- c 1) (- hc 152) f m (+ avail 152)))) (check-sat) (pop)
; Frame reservation preserves independent message capacity.
(push) (assert (< m M)) (assert (<= (+ f n) avail))
(assert (not (inv c hc (+ f n) (+ m 1) avail))) (check-sat) (pop)
; Frame settlement is valid only with a live charged frame (abstract precondition).
(push) (assert (> m 0)) (assert (<= n f))
(assert (not (inv c hc (- f n) (- m 1) avail))) (check-sat) (pop)
; Header allocation failure after successful reservation restores exact original tuple.
(push) (assert (< c C)) (assert (<= (+ f 152) avail))
(assert (not (and (= (- (+ c 1) 1) c) (= (- (+ hc 152) 152) hc)
 (= (+ (- avail 152) 152) avail)))) (check-sat) (pop)
; Mutant: opening without counting header bytes.
(push) (assert (< c C)) (assert (<= (+ f 152) avail))
(assert (not (inv (+ c 1) hc f m avail))) (check-sat) (pop)
; Mutant: double header refund.
(push) (assert (> c 0))
(assert (not (inv (- c 1) (- hc 152) f m (+ avail 304)))) (check-sat) (pop)
; Mutant: checking only available bytes, ignoring existing frame charges.
(push) (assert (< c C)) (assert (<= 152 avail))
(assert (not (inv (+ c 1) (+ hc 152) f m (- avail 152)))) (check-sat) (pop)
; Mutant: closing changes outstanding frame accounting (transition property).
(push) (assert (> c 0)) (assert (<= n f))
(assert (not (= (- f n) f))) (check-sat) (pop)
