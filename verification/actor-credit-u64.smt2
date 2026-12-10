; Bit-precise local arithmetic lemmas for aggregate credit accounting.
; The guards abstract valid ownership and atomic updates, not Rust refinement.
(set-logic QF_BV)
(declare-const total (_ BitVec 64))
(declare-const avail (_ BitVec 64))
(declare-const used (_ BitVec 64))
(declare-const count (_ BitVec 64))
(declare-const cap (_ BitVec 64))
(declare-const n (_ BitVec 64))
(define-fun wide ((x (_ BitVec 64))) (_ BitVec 65) ((_ zero_extend 1) x))
(define-fun H () (_ BitVec 64) (_ bv152 64))
(define-fun one () (_ BitVec 64) (_ bv1 64))
(assert (and (bvule used avail) (bvule avail total) (bvule count cap)))
; Subtraction-based frame admission implies no addition wrap and preserves capacity.
(push) (assert (bvule n (bvsub avail used)))
(assert (or (not (= (wide (bvadd used n)) (bvadd (wide used) (wide n)))) (bvugt (bvadd used n) avail)))
(check-sat) (pop)
; Header admission cannot underflow available capacity or invalidate existing frames.
(push) (assert (bvule H (bvsub avail used)))
(assert (or (bvult avail H) (bvult (bvsub avail H) used)))
(check-sat) (pop)
; Header refund under a valid outstanding charge cannot wrap or exceed total.
(push) (assert (bvule H (bvsub total avail)))
(assert (or (not (= (wide (bvadd avail H)) (bvadd (wide avail) (wide H)))) (bvugt (bvadd avail H) total)))
(check-sat) (pop)
; Increment under independent count cap cannot wrap.
(push) (assert (bvult count cap))
(assert (or (not (= (wide (bvadd count one)) (bvadd (wide count) (wide one)))) (bvugt (bvadd count one) cap)))
(check-sat) (pop)
; Valid refund subtracts exactly the charged bytes.
(push) (assert (bvule n used))
(assert (not (= (bvadd (wide (bvsub used n)) (wide n)) (wide used))))
(check-sat) (pop)
; Valid count release cannot underflow.
(push) (assert (bvugt count (_ bv0 64)))
(assert (not (= (bvadd (wide (bvsub count one)) (wide one)) (wide count))))
(check-sat) (pop)
; Mutant: wrapped sum used as capacity guard.
(push) (assert (bvule (bvadd used n) avail))
(assert (not (= (wide (bvadd used n)) (bvadd (wide used) (wide n)))))
(check-sat) (pop)
; Mutant: omit header refund authority/headroom.
(push) (assert (not (= (wide (bvadd avail H)) (bvadd (wide avail) (wide H)))))
(check-sat) (pop)
; Mutant: decrement zero count.
(push) (assert (= count (_ bv0 64)))
(assert (not (= (bvadd (wide (bvsub count one)) (wide one)) (wide count))))
(check-sat) (pop)
