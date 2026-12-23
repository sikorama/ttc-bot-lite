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
| `DISCORD_WEBHOOK_URL` | oui | Webhook Discord des comptes rendus, des productions et des cartes des viewers. |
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

## Console

La console est une page web, sur la machine du propriétaire, qui montre les messages adressés au bot pendant un stream, permet d'y répondre à sa place et de garder les bonnes réponses. Le tunnel SSH ouvert et `MCP_TOKEN` dans le `.env` (celui du bot) :

```sh
npm run console
```

puis ouvrir <http://127.0.0.1:8788> (`CONSOLE_PORT` pour changer de port, `MCP_PORT` pour celui du tunnel). Tant que la page est ouverte, une interpellation dont le bot ne reconnaît pas le thème attend une réponse pendant 2 minutes avant la réponse automatique ; page fermée, le bot répond seul, en 5 à 20 secondes.

Sous chaque interpellation en attente, Claude propose deux réponses, à envoyer telles quelles ou modifiées ; rien ne part sans validation. Elles viennent de la commande `claude` (Claude Code) de la machine, avec le compte qui y est connecté : les messages adressés au bot passent donc par ce compte. Sans elle, la console marche, sans propositions. Leur contexte se lit dans `console/contexte/` (non versionné), relu à chaque demande : `contexte.md`, notes libres sur les streamers, le programme et les sujets à éviter, et l'export CSV de StreamerSonglist.

## Importer les villes (géocodage de `!from`)

`!from` cherche la localisation dans une table de villes, à remplir une fois (puis à chaque nouvelle version du fichier) depuis la base *World Cities Database – Basic* de simplemaps. Le fichier se télécharge à la main sur <https://simplemaps.com/data/world-cities>, et se range dans `cities/` (non versionné) :

```sh
npm run import-cities -- cities/worldcities.csv
```

La commande écrit dans la base de `DATABASE_PATH` (même défaut que le bot), crée le schéma au besoin et remplace l'import précédent ; elle prend environ une seconde. Les localisations déjà enregistrées gardent leurs coordonnées.

Données des villes : [simplemaps.com](https://simplemaps.com/data/world-cities), *World Cities Database – Basic*, sous licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Importer l'archive de l'ancien bot

```sh
npm run import-mongo -- <archive> <correspondance.csv>
```

La commande lit une archive `mongodump --archive` non compressée de l'ancien bot et importe, dans la base de `DATABASE_PATH`, tout ou rien :

- les localisations de tous les viewers de l'archive (toutes chaînes confondues), re-géocodées depuis le texte tapé comme un `!from`, avec leur date de déclaration d'origine ; pour un login déclaré plusieurs fois, seule la déclaration la plus récente compte. Un viewer est créé pour chaque localisation, avec l'identifiant Twitch, le login et le nom affiché du fichier de correspondance ;
- les lignes de salutation personnelles actives destinées à la chaîne (`TWITCH_CHANNEL`) et les lignes de langue qui manquent au bot.

Elle crée le schéma au besoin, refuse sans rien écrire une base qui a déjà des localisations ou des lignes personnelles, ou dont la table des villes est vide, puis affiche un bilan.

**Fichier de correspondance.** L'archive identifie les viewers par leur login, le bot par leur identifiant Twitch. La traduction se fait à l'avance, hors du bot, par l'API Helix (`GET /helix/users?login=…`, jeton d'application, 100 logins par requête), dans un CSV `login,user_id,display_name,status` (logins en minuscules). Seules les lignes qui ont un `user_id` servent ; la localisation d'un login sans identifiant (compte introuvable, login invalide) est abandonnée et comptée dans le bilan.

**Procédure.** La base se construit hors du serveur, puis remplace celle du serveur :

1. Sur la machine du propriétaire, avec une base neuve (`DATABASE_PATH` vers un fichier qui n'existe pas) : `npm run import-cities -- cities/worldcities.csv`, puis `npm run import-mongo -- <archive> <correspondance.csv>` ; contrôler le bilan.
2. Sur le serveur : `make backup`, puis `make down`.
3. Copier la base construite à la place de `DATA_DIR/ttc-bot.sqlite` (et supprimer les fichiers `-wal` et `-shm` de l'ancienne base s'il en reste).
4. `make up`.

L'archive et le fichier de correspondance contiennent des données personnelles : ils ne se versionnent jamais.

## Générer les cartes des viewers sans le MCP

```sh
npm run render-images -- [--out <dossier>] [--svg] [vue ...]
```

La commande dessine les cartes des viewers et la répartition par pays à partir de la base, ouverte en lecture seule (le bot peut tourner), et écrit `<vue>.png` (et `<vue>.svg` avec `--svg`) dans le dossier choisi, par défaut `images/` à côté de la base, en remplaçant les fichiers précédents. Vues, écrites dans cet ordre quel que soit celui des arguments : `world`, `europe`, `north_america`, `south_america`, `countries` ; toutes sans argument. Elle ne poste rien : la publication sur Discord passe par l'outil MCP `publish_localisation_images`.

Sur le serveur : `make images` (bot en marche) écrit dans `DATA_DIR/images` ; `make images VIEWS="world europe" SVG=1` pour choisir les vues et ajouter les SVG.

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
