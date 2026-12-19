/* global __ENV */
import http from 'k6/http';
import { check } from 'k6';

// Concurrency profile for the detection endpoint.
//
// VUs are concurrent virtual users, NOT requests per second: each iteration
// performs exactly one request, so the achieved RPS depends on server latency
// (RPS ~= VUs / latency). Report both when comparing runs.
//
//   k6 run bench/k6/gateway-load.js
//   BASE_URL=http://host:8000 API_KEY=... k6 run bench/k6/gateway-load.js
export const options = {
  scenarios: {
    ramp: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '1m', target: 100 },
        { duration: '2m', target: 1000 },
        { duration: '2m', target: 5000 },
        { duration: '1m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<2000', 'p(99)<5000'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8000';
const API_KEY = __ENV.API_KEY || '';

const payload = JSON.stringify({
  text: 'Contact Rahul Sharma at rahul.sharma@example.com or +91 98450 12345.',
});

export default function () {
  const response = http.post(`${BASE_URL}/detect`, payload, {
    headers: {
      'Content-Type': 'application/json',
      ...(API_KEY ? { 'X-API-Key': API_KEY } : {}),
    },
    tags: { endpoint: 'detect' },
  });
  check(response, {
    'detect accepted or quota-limited': (result) =>
      result.status === 200 || result.status === 402,
  });
}
