# Payment-cost recovery deployment artifacts

Preparation only. These bundles are not deployed.

`create-subscription-payment.deploy.json` keeps deployed version 5 shared dependencies and applies the local payment-cost recovery entrypoint.

`admin-api.deploy.json` starts from deployed version 27 and adds only fee, fee-GST, and net-settlement reporting. It preserves deployed reminder behavior.

Each JSON file contains the Supabase `deploy_edge_function` arguments. Apply and verify the migration before deploying either bundle.

