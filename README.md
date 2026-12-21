# ttc-bot

Bot Twitch minimaliste de la chaîne The Tangerine Club. Le vocabulaire est dans `GLOSSARY.md`, les décisions d'architecture dans `docs/adr/`.

## Lancer le bot

Il faut Node 22.18 ou plus : le bot tourne directement sur les sources TypeScript, sans étape de build.

```sh
npm install
npm start
```

`npm start` lit un fichier `.env` à la racine s'il existe (non versionné), sinon l'environnement du processus. Une variable obligatoire manquante arrête le démarrage avec la liste de celles qui manquent.

| Variable | Obligatoire | Rôle |
|---|---|---|
| `CHANNEL_NAME` | oui | Login du compte du bot dans le chat. |
| `CHANNEL_PASSWORD` | oui | Jeton IRC du compte du bot, avec ou sans le préfixe `oauth:`. |
| `CLIENT_ID`, `CLIENT_SECRET` | oui | Application Twitch, pour l'API Helix (détection du live). |
| `DISCORD_WEBHOOK_URL` | oui | Webhook Discord des comptes rendus et des productions. |
| `MCP_TOKEN` | oui | Jeton bearer du serveur MCP, 32 caractères au moins (`openssl rand -hex 32`). |
| `TWITCH_CHANNEL` | non | Chaîne servie ; `thetangerineclub` par défaut. |
| `MCP_PORT` | non | Port du serveur MCP ; `8787` par défaut. |
| `DATABASE_PATH` | non | Base SQLite ; `data/ttc-bot.sqlite` par défaut, créée au besoin. |

Les migrations du schéma s'appliquent au démarrage. Le bot se reconnecte seul au chat après une coupure.

## Atteindre le MCP par un tunnel SSH

Le serveur MCP (Streamable HTTP, chemin `/mcp`) n'écoute que sur `127.0.0.1` de la machine du bot et exige le jeton bearer (voir `docs/adr/0001-mcp-embarque-tunnel-ssh.md`). Depuis la machine du propriétaire, ouvrir un tunnel :

```sh
ssh -N -L 8787:127.0.0.1:8787 <utilisateur>@<machine-du-bot>
```

puis déclarer le serveur dans le client MCP, par exemple pour Claude Code :

```sh
claude mcp add --transport http ttc-bot http://127.0.0.1:8787/mcp \
  --header "Authorization: Bearer <MCP_TOKEN>"
```

Sans tunnel ou sans jeton valide, le serveur ne répond pas (`401`).

## Importer les villes (géocodage de `!from`)

`!from` cherche la localisation dans une table de villes, à remplir une fois (puis à chaque nouvelle version du fichier) depuis la base *World Cities Database – Basic* de simplemaps. Le fichier se télécharge à la main sur <https://simplemaps.com/data/world-cities>, et se range dans `cities/` (non versionné) :

```sh
npm run import-cities -- cities/worldcities.csv
```

La commande écrit dans la base de `DATABASE_PATH` (même défaut que le bot), crée le schéma au besoin et remplace l'import précédent ; elle prend environ une seconde. Les localisations déjà enregistrées gardent leurs coordonnées.

Données des villes : [simplemaps.com](https://simplemaps.com/data/world-cities), *World Cities Database – Basic*, sous licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Importer l'archive de l'ancien bot

```sh
npm run import-mongo -- <archive> <logins.csv>
```

La commande lit une archive `mongodump --archive` non compressée de l'ancien bot et importe, dans la base de `DATABASE_PATH`, les lignes de salutation personnelles actives destinées à la chaîne (`TWITCH_CHANNEL`) et les lignes de langue qui manquent au bot, puis affiche un bilan. Elle crée le schéma au besoin et refuse, sans rien écrire, une base qui a déjà des lignes personnelles. L'archive et le fichier de correspondance des logins contiennent des données personnelles : ils ne se versionnent pas.

## Docker

Sur le serveur, le bot tourne en conteneur, redémarré automatiquement (`compose.yml`). Le `Makefile` regroupe les opérations ; `make` seul les liste.

1. Cloner le dépôt, créer le `.env` (voir « Lancer le bot ») et déposer le fichier des villes dans `cities/`.
2. `make build`, puis `make import-cities` (qui démarre aussi le bot).
3. Ensuite : `make logs`, `make status`, `make restart`, `make backup`, et `make update` pour récupérer le code et relancer.

Le conteneur partage le réseau du serveur (`network_mode: host`) : le MCP écoute donc sur `127.0.0.1` du serveur, comme hors conteneur, et s'atteint par le même tunnel SSH (`make tunnel SERVER=utilisateur@hote` depuis la machine du propriétaire). La base est dans `DATA_DIR` (`./data` par défaut, surchargeable : `make up DATA_DIR=/srv/ttc-bot`) ; le conteneur tourne sous l'UID de l'utilisateur qui lance `make`, pour pouvoir y écrire. L'import des villes arrête le bot le temps de l'import, puis le relance.

## Tests

```sh
npm test
```
