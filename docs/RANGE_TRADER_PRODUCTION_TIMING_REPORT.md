# Range Trader timing evidence

2026-11-29 (Africa/Dar_es_Salaam). The existing UTC grid and engine suites passed all 36 scenarios with an isolated Node test harness and the existing fake clock and mock broker. The checks include immediate entry, delayed preparation, 4-minute and 127-minute Force Sync plans, duplicate deliveries, and STOP. Local Deriv protocol fixtures exercise authenticated account balance, symbol and duration mapping, stake proposals, sell request shape, and unknown settlement handling.

No actual Cloudflare alarm delivery, broker practice order, real-money order, or production entry/expiry timing was measured during this checkpoint. Use deployed alarm and broker timestamps to calculate latency and expiry drift before production acceptance.
