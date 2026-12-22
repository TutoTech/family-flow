# Scripts de retour arrière de la base

Ces scripts ne sont **pas** des migrations : le déploiement ne les applique jamais. Ils s'exécutent à la main, avec le
rôle `postgres`, quand une image de l'application est remise en ligne alors que la base contient une migration que
cette image ne sait pas utiliser.

| Migration | Avant de remettre une image antérieure | Quand l'image récente revient |
|---|---|---|
| `20261222200000_verification_pin_serveur.sql` | `20261222200000_avant_retour_version_precedente.sql` | `20261222200000_apres_retour_version_actuelle.sql` |

Les deux scripts d'une même migration sont inverses l'un de l'autre et rejouables. La procédure complète est dans
`docs/deployment.md` (section « Procédure de Retour Arrière »).
