# rollback

every workpath declares failure/rollback. autonomous dev/preview, prod autonomous on verification failure, oz informed immediately. deploy previous bundle/switch, service previous unit/config, dns previous record, data backup before migration.

stage1 implemented: `casu deploy rollback <project> [dev|preview]` records current live token, redeploys previous known-good through driver (new token minted), verifies token changed + health, audit `deploy-rollback` links previous/new token. prod rollback verification-failure only, not stage1.
