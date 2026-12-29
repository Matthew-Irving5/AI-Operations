# Staging forecast example

Sign in to staging with the normal owner and AAL2 session. Open
`/spend-forecasting?qa=forecast` to view synthetic, read-only forecast metrics.
The December 2026 recurring cap is USD 12.345678. The page labels the example
and does not read live spend data.

Use these paths to check additional states.

| Path                                          | Expected result                                                               |
| --------------------------------------------- | ----------------------------------------------------------------------------- |
| `/spend-forecasting?qa=forecast&cap=missing`  | No recurring hard cap is available yet                                        |
| `/spend-forecasting?qa=forecast&cap=denied`   | Recurring hard cap could not be loaded                                        |
| `/spend-forecasting?qa=forecast&cap=adjacent` | January 2027 USD 99.876543 is labelled January, alongside December's forecast |

The example is enabled only when the server deployment has `APP_ENV=staging`.
To remove it, delete `forecast-qa.ts`, `forecast-qa.test.tsx`, this document,
and the `forecastExample` and `requireAal2` imports and example branch in the
spend forecasting page. No database or budget cleanup is needed.
