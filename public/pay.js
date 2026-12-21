// Razorpay Checkout for the public payment page (no inline scripts – CSP).
(function () {
  var b = document.getElementById('rzp');
  if (!b || !window.Razorpay) return;
  b.addEventListener('click', function () {
    var d = b.dataset;
    var rzp = new window.Razorpay({
      key: d.key, order_id: d.order, amount: d.amount, currency: 'INR', name: 'Krish Real Estate',
      prefill: { name: d.name, contact: d.phone, email: d.email }, theme: { color: '#0d6b58' },
      handler: function (r) {
        fetch('/pay/' + d.token + '/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) })
          .then(function () { location.reload(); });
      },
    });
    rzp.open();
  });
})();
