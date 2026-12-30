; Atomic accounting abstraction. H is any positive header charge.
(set-logic QF_LIA)
(declare-const H Int)
(declare-const B Int)
(declare-const C Int)
(declare-const M Int)
(declare-const hc Int)
(declare-const c Int)
(declare-const a Int)
(declare-const b Int)
(declare-const m Int)
(declare-const u Int)
(declare-const n Int)
; hc denotes total header bytes; multiplication by symbolic H is avoided.
(define-fun inv ((h Int) (k Int) (x Int) (y Int) (q Int) (z Int)) Bool
 (and (>= h 0) (>= k 0) (<= k C) (>= x 0) (>= y 0)
      (>= q 0) (<= q M) (= z (+ h x y)) (<= z B)))
(assert (and (> H 0) (> n 0) (inv hc c a b m u)))
; Open: independently reserve header bytes and connection count.
(push) (assert (< c C)) (assert (<= (+ u H) B))
(assert (not (inv (+ hc H) (+ c 1) a b m (+ u H)))) (check-sat) (pop)
; Reserve a frame: independently reserve bytes and message count.
(push) (assert (< m M)) (assert (<= (+ u n) B))
(assert (not (inv hc c (+ a n) b (+ m 1) (+ u n)))) (check-sat) (pop)
; Close: existing released header, no mutation to frame balances.
(push) (assert (> c 0)) (assert (<= H hc))
(assert (not (inv (- hc H) (- c 1) a b m (- u H)))) (check-sat) (pop)
; Settle: existing released frame, no mutation to header balances.
(push) (assert (> m 0)) (assert (<= n a))
(assert (not (inv hc c (- a n) b (- m 1) (- u n)))) (check-sat) (pop)
; Open mutant: omit shared byte cap.
(push) (assert (< c C))
(assert (not (inv (+ hc H) (+ c 1) a b m (+ u H)))) (check-sat) (pop)
; Frame mutant: omit independent message cap.
(push) (assert (<= (+ u n) B))
(assert (not (inv hc c (+ a n) b (+ m 1) (+ u n)))) (check-sat) (pop)
; Close mutant: refund frame bytes as well as header bytes.
(push) (assert (> c 0)) (assert (<= H hc)) (assert (<= n a))
(assert (not (inv (- hc H) (- c 1) a b m (- u H n)))) (check-sat) (pop)
; Refund mutant: subtract frame charge twice.
(push) (assert (> m 0)) (assert (<= n a))
(assert (not (inv hc c (- a n) b (- m 1) (- u n n)))) (check-sat) (pop)
