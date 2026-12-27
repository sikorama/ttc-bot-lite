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
| `CLIENT_ID`, `CLIENT_SECRET` | oui | Application Twitch, pour l'API Helix (détection du live, profil des raideurs). |
| `DISCORD_WEBHOOK_URL` | oui | Webhook Discord des comptes rendus, des soutiens YouTube et des productions. |
| `MCP_TOKEN` | oui | Jeton bearer du serveur MCP, 32 caractères au moins (`openssl rand -hex 32`). |
| `TWITCH_CHANNEL` | non | Chaîne servie ; `thetangerineclub` par défaut. |
| `YOUTUBE_CHANNEL` | non | Identifiant de la chaîne YouTube dont les soutiens sont relevés après chaque stream ; celle de The Tangerine Club par défaut. |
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

La console est une page web, sur la machine du propriétaire, qui montre les messages adressés au bot pendant un stream et ceux adressés au propriétaire, permet de répondre à la place du bot, de garder les bonnes réponses et d'écrire des lignes pour les raideurs, et prévient par un son. Le tunnel SSH ouvert et `MCP_TOKEN` dans le `.env` (celui du bot) :

```sh
npm run console
```

puis ouvrir <http://127.0.0.1:8788> (`CONSOLE_PORT` pour changer de port, `MCP_PORT` pour celui du tunnel). Tant que la page est ouverte, une interpellation dont le bot ne reconnaît pas le thème attend une réponse pendant 2 minutes avant la réponse automatique ; page fermée, le bot répond seul, en 15 à 45 secondes.

Sous chaque interpellation en attente, Claude propose deux réponses, à envoyer telles quelles ou modifiées ; rien ne part sans validation. Elles viennent de la commande `claude` (Claude Code) de la machine, avec le compte qui y est connecté : les messages adressés au bot passent donc par ce compte. Sans elle, la console marche, sans propositions. Leur contexte se lit dans `console/contexte/` (non versionné), relu à chaque demande : `contexte.md`, notes libres sur les streamers, le programme et les sujets à éviter, et l'export CSV de StreamerSonglist.

Sous les interpellations, une fiche par raideur sans ligne de salutation personnelle avec `#twitch`, même hors stream : son raid, sa bio, son dernier stream, et trois lignes proposées par Claude. « Enregistrer » garde les lignes cochées et celle écrite à la main, pour ses prochains shoutouts et salutations ; rien ne part dans le chat. « Ignorer » écarte la fiche jusqu'à son prochain raid. La bio et le titre passent eux aussi par le compte de la commande `claude`.

« Pour toi » montre les messages adressés au propriétaire, pendant un stream ou non : ceux qui contiennent son pseudo, avec ou sans `@`, ou un de ses surnoms, à donner dans « Réglages » (un surnom écrit avec un `@` ne compte que comme mention). On y répond dans le chat, avec son propre compte. Le bot garde les 50 derniers en mémoire, 24 heures au plus : un redémarrage les perd. Ils ne sont ni enregistrés en base, ni transmis à Claude par la console.

Les sons, coupés au départ, s'activent par le bouton de l'en-tête ou dans « Réglages », avec le volume et une case par type : interpellation en attente, message au propriétaire, fiche de raideur prête, bot injoignable depuis 15 secondes. Le navigateur retient ces réglages et le dernier message vu. Après un rechargement de la page, il peut bloquer le son jusqu'au premier clic ; le bouton de l'en-tête le dit.

« Nourriture », dans « Réglages », dose ce que `#food` donne dans les phrases du bot : un curseur de 0 (jamais) à 10 par garniture, avec le pourcentage obtenu. Le bot garde ce réglage.

## Varier les phrases du bot

Une ligne (salutation, réponse, shoutout) peut contenir les variables d'une garniture, remplacées à l'envoi par un élément tiré au hasard, jamais deux fois de suite le même : `#cheese` donne son nom (« Comté »), `#some_cheese` sa portion (« a slice of Comté »). De même pour `#fruit` et `#cookie` ; `#food` et `#some_food` tirent d'abord la garniture. Le bot refuse une ligne dont une variable n'existe pas.

Les garnitures se gèrent par le MCP : `list_fillings`, `save_filling` (en créer une donne aussitôt ses deux variables), `add_filling_item`, `delete_filling_item`, `delete_filling`, `set_food_weights`.

## Importer les villes (géocodage de `!from`)

`!from` cherche la localisation dans une table de villes, à remplir une fois (puis à chaque nouvelle version du fichier) depuis la base *World Cities Database – Basic* de simplemaps. Le fichier se télécharge à la main sur <https://simplemaps.com/data/world-cities>, et se range dans `cities/` (non versionné) :

```sh
npm run import-cities -- cities/worldcities.csv
```

La commande écrit dans la base de `DATABASE_PATH` (même défaut que le bot), crée le schéma au besoin et remplace l'import précédent ; elle prend environ une seconde. Tant que les villes ont été importées par une version du bot sans les régions, un lieu donné avec sa région (« austin mn usa ») n'est pas départagé : relancer l'import. Les localisations déjà enregistrées gardent leurs coordonnées ; l'outil MCP `retry_localisations` cherche à nouveau celles qui n'ont pas de ville.

Données des villes : [simplemaps.com](https://simplemaps.com/data/world-cities), *World Cities Database – Basic*, sous licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Générer les cartes des viewers

Sur la machine du propriétaire, jamais sur le serveur : la conversion en PNG y bloquerait le bot et saturerait la machine.

```sh
npm run render-images -- [--bot] [--out <dossier>] [--svg] [--from <date> [--to <date>]] [vue ...]
```

Avec `--bot`, la commande demande les dessins au bot en marche, en un seul appel par le tunnel SSH (`MCP_TOKEN` et `MCP_PORT`, comme la console). Sans `--bot`, elle dessine à partir d'une copie de la base, celle de `DATABASE_PATH`, ouverte en lecture seule. Dans les deux cas, elle fait elle-même les PNG et écrit `<vue>.png` (et `<vue>.svg` avec `--svg`) dans le dossier choisi, par défaut `images/` à côté de la base, en remplaçant les fichiers précédents.

Vues, écrites dans cet ordre quel que soit celui des arguments : `world`, `europe`, `north_america`, `south_america`, `countries` ; toutes sans argument. Avec `--from` (et `--to`, compris dans la période), au format `AAAA-MM-JJ` en UTC, seuls comptent les viewers qui ont une présence à un stream commencé dans la période ; un début antérieur au premier stream enregistré y est ramené.

Rien n'est publié : les PNG se déposent à la main sur Discord, qui n'affiche pas les SVG.

## Docker

Sur le serveur, le bot tourne en conteneur, redémarré automatiquement (`compose.yml`). Le `Makefile` regroupe les opérations ; `make` seul les liste.

1. Cloner le dépôt, créer le `.env` (voir « Lancer le bot ») et déposer le fichier des villes dans `cities/`.
2. `make build`, puis `make import-cities` (qui démarre aussi le bot).
3. Ensuite : `make logs`, `make status`, `make restart`, `make backup`, et `make update` pour récupérer le code et relancer.

Pour lancer le conteneur avec un autre outil que ce `Makefile`, `make image` construit seulement l'image, sans la démarrer. L'image et le conteneur s'appellent `ttc-bot` ; pour un autre nom, définir `BOT` dans le `.env` ou à l'appel (`make image BOT=mon-bot`). `make logs`, `restart`, `shell` et `backup` visent le conteneur de ce nom, quel que soit l'outil qui l'a lancé.

Le conteneur partage le réseau du serveur (`network_mode: host`) : le MCP écoute donc sur `127.0.0.1` du serveur, comme hors conteneur, et s'atteint par le même tunnel SSH (`make tunnel SERVER=utilisateur@hote` depuis la machine du propriétaire). La base est dans `DATA_DIR` (`./data` par défaut, à régler dans le `.env` ou à l'appel : `make up DATA_DIR=/srv/ttc-bot`) ; le conteneur tourne sous l'UID de l'utilisateur qui lance `make`, pour pouvoir y écrire. L'import des villes arrête le bot le temps de l'import, puis le relance. `make backup` copie la base, bot en marche, dans `BACKUP_DIR` (`DATA_DIR/backups` par défaut), à régler de la même façon. Ce dossier est monté sur `/backups` : un conteneur lancé par un autre outil doit avoir le même montage, et l'utilisateur du conteneur le droit d'y écrire.

## Tests

```sh
npm test
```

`npm test` couvre le chatbot et la console, et se lance avant un push. Deux parties ont leur commande, à lancer seulement quand on les modifie :

```sh
npm run test:mcp      # accès MCP et outil SQL
npm run test:cartes   # cartes des viewers : vraies images, gourmand en mémoire
```
