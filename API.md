# PlayMesh local REST API

The application serves JSON under `/api`. Supply an access token using `Authorization: Bearer <token>`. Login and refresh use same-origin HttpOnly cookies. Validation errors carry an `error` string. Authentication, permission, missing resource and conflict errors return 401, 403, 404 and 409 respectively. Creation generally returns 201.

## Example requests

```http
GET /api/matches?lat=22.75&lng=75.89&radius=5&budget=150&open=true&sort=nearest&page=1
```

Discovery returns up to 24 matches per page. The distance field is in kilometres. Dates are ISO timestamps. Prices are INR per player. A pending proposal can carry an unconfirmed price.

```http
POST /api/matches/:id/join
Content-Type: application/json
Authorization: Bearer <access-token>

{"waitlist":true}
```

The response includes the reservation state. Designated sessions require a separately supplied eligibility attestation. Retrying a confirmed reservation preserves the existing place.

```http
POST /api/assistant/approve
Content-Type: application/json
Authorization: Bearer <access-token>

{"message":12,"match":"<match-uuid>","approved":true}
```

Use multipart form field `photo` for uploads. JPEG, PNG and WebP are accepted up to 5 MB. A group or venue ID never grants ownership on its own.

## Endpoint inventory

Implementation links below contain the Zod input schemas, response fields, status codes and ownership checks.

### [app](server/app.ts)

| Method | Path |
|---|---|
| GET | `/api/info` |
| GET | `/api/health` |

### [assistant-actions](server/assistant-actions.ts)

| Method | Path |
|---|---|
| POST | `/api/assistant/execute` |

### [assistant](server/assistant.ts)

| Method | Path |
|---|---|
| GET | `/api/assistant` |
| POST | `/api/assistant` |
| POST | `/api/assistant/activate` |
| POST | `/api/assistant/approve` |

### [challenges](server/challenges.ts)

| Method | Path |
|---|---|
| POST | `/api/challenges` |
| GET | `/api/challenges` |
| POST | `/api/challenges/:id/accept` |
| POST | `/api/challenges/:id/manage` |

### [community](server/community.ts)

| Method | Path |
|---|---|
| GET | `/api/venues` |
| GET | `/api/venues/:id` |
| POST | `/api/venues` |
| GET | `/api/groups` |
| GET | `/api/groups/:id` |
| POST | `/api/groups` |
| POST | `/api/groups/:id/join` |
| DELETE | `/api/groups/:id/members/:member` |
| GET | `/api/players` |
| POST | `/api/blocks` |
| GET | `/api/notifications` |
| PUT | `/api/notifications/read` |
| GET | `/api/conversations` |
| POST | `/api/chat/:kind/:id/read` |
| GET | `/api/chat/:kind/:id` |
| POST | `/api/chat/:kind/:id` |
| POST | `/api/reports` |
| GET | `/api/admin` |
| POST | `/api/admin` |

### [home](server/home.ts)

| Method | Path |
|---|---|
| GET | `/api/home` |

### [making](server/making.ts)

| Method | Path |
|---|---|
| GET | `/api/intents/:id/opportunities` |
| GET | `/api/intents` |
| POST | `/api/intents` |
| DELETE | `/api/intents/:id` |
| GET | `/api/demand` |
| GET | `/api/matches/:id/balance` |
| POST | `/api/matches/:id/confirm-venue` |
| GET | `/api/matches/:id/merge-options` |
| POST | `/api/matches/:id/decline-merge` |
| POST | `/api/matches/:id/merge` |

### [management](server/management.ts)

| Method | Path |
|---|---|
| GET | `/api/matches/:id/requests` |
| POST | `/api/matches/:id/decision` |
| PUT | `/api/matches/:id/roster` |
| PUT | `/api/groups/:id/settings` |
| GET | `/api/groups/:id/requests` |
| POST | `/api/groups/:id/requests` |
| GET | `/api/groups/:id/openings` |
| POST | `/api/groups/:id/openings` |
| POST | `/api/openings/:id/apply` |
| GET | `/api/groups/:id/applications` |
| POST | `/api/groups/:id/applications` |
| POST | `/api/groups/:id/transfer` |
| GET | `/api/groups/:id/announcements` |
| POST | `/api/groups/:id/announcements` |

### [matches](server/matches.ts)

| Method | Path |
|---|---|
| GET | `/api/activities` |
| GET | `/api/locations` |
| GET | `/api/matches` |
| GET | `/api/matches/:id` |
| GET | `/api/my-games` |
| GET | `/api/saved` |
| POST | `/api/matches` |
| PATCH | `/api/matches/:id` |
| POST | `/api/matches/:id/join` |
| POST | `/api/matches/:id/leave` |
| POST | `/api/matches/:id/cancel` |
| PUT | `/api/matches/:id/save` |

### [operations](server/operations.ts)

| Method | Path |
|---|---|
| POST | `/api/auth/request-email` |
| POST | `/api/auth/redeem` |
| GET | `/api/venues/:id/sessions` |
| POST | `/api/venues/:id/sessions` |
| PUT | `/api/venues/:id/favourite` |
| GET | `/api/favourites` |
| GET | `/api/matches/:id/roster` |
| POST | `/api/matches/:id/equipment` |
| POST | `/api/matches/:id/check-in` |
| POST | `/api/matches/:id/review` |
| GET | `/api/matches/:id/reviews` |
| PUT | `/api/matches/:id/result` |
| GET | `/api/me/attendance` |

### [preferences](server/preferences.ts)

| Method | Path |
|---|---|
| PUT | `/api/preferences` |
| POST | `/api/subscriptions` |
| GET | `/api/subscriptions` |
| DELETE | `/api/subscriptions/:activity` |
| GET | `/api/recommendations` |

### [search](server/search.ts)

| Method | Path |
|---|---|
| GET | `/api/search` |

### [security](server/security.ts)

| Method | Path |
|---|---|
| GET | `/api/auth/state` |
| POST | `/api/auth/register` |
| POST | `/api/auth/login` |
| POST | `/api/auth/refresh` |
| POST | `/api/auth/logout` |
| GET | `/api/me` |
| PUT | `/api/me` |
| DELETE | `/api/me` |

### [uploads](server/uploads.ts)

| Method | Path |
|---|---|
| GET | `/api/photos/:kind/:id` |
| POST | `/api/photos/:kind/:id` |
| PUT | `/api/photos/:kind/:id/order` |
| DELETE | `/api/photos/:id` |

### [venues-admin](server/venues-admin.ts)

| Method | Path |
|---|---|
| GET | `/api/owner` |
| PATCH | `/api/venues/:id` |
| POST | `/api/venues/:id/verification` |
| POST | `/api/matches/:id/offer` |
| GET | `/api/moderation` |
| POST | `/api/moderation` |
| POST | `/api/activities` |

## Place lookup

`GET /api/places/search?q=...` returns labelled coordinates and an `offline` flag when only local venue addresses are available. Submit at least two characters. `GET /api/places/reverse?lat=...&lng=...` returns a city and display label or empty strings when no nearby address is known.
