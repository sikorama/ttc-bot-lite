# Importer l'archive de l'ancien bot

Script à usage unique, déjà utilisé, gardé pour mémoire : hors de l'image Docker, sans tests ni vérification des types. Il s'appuie sur le code de `src/` et peut cesser de marcher quand celui-ci change.

```sh
node --env-file-if-exists=.env archive/import-mongo/importMongo.ts <archive> <correspondance.csv>
```

La commande lit une archive `mongodump --archive` non compressée de l'ancien bot et importe, dans la base de `DATABASE_PATH`, tout ou rien :

- les localisations de tous les viewers de l'archive (toutes chaînes confondues), re-géocodées depuis le texte tapé comme un `!from`, avec leur date de déclaration d'origine ; pour un login déclaré plusieurs fois, seule la déclaration la plus récente compte. Un viewer est créé pour chaque localisation, avec l'identifiant Twitch, le login et le nom affiché du fichier de correspondance ;
- les lignes de salutation personnelles actives destinées à la chaîne (`TWITCH_CHANNEL`) et les lignes de langue qui manquent au bot.

Elle crée le schéma au besoin, refuse sans rien écrire une base qui a déjà des localisations ou des lignes personnelles, ou dont la table des villes est vide, puis affiche un bilan.

**Fichier de correspondance.** L'archive identifie les viewers par leur login, le bot par leur identifiant Twitch. La traduction se fait à l'avance, hors du bot, par l'API Helix (`GET /helix/users?login=…`, jeton d'application, 100 logins par requête), dans un CSV `login,user_id,display_name,status` (logins en minuscules). Seules les lignes qui ont un `user_id` servent ; la localisation d'un login sans identifiant (compte introuvable, login invalide) est abandonnée et comptée dans le bilan.

**Procédure.** La base se construit hors du serveur, puis remplace celle du serveur :

1. Sur la machine du propriétaire, avec une base neuve (`DATABASE_PATH` vers un fichier qui n'existe pas) : `npm run import-cities -- cities/worldcities.csv`, puis `node --env-file-if-exists=.env archive/import-mongo/importMongo.ts <archive> <correspondance.csv>` ; contrôler le bilan.
2. Sur le serveur : `make backup`, puis `make down`.
3. Copier la base construite à la place de `DATA_DIR/ttc-bot.sqlite` (et supprimer les fichiers `-wal` et `-shm` de l'ancienne base s'il en reste).
4. `make up`.

L'archive et le fichier de correspondance contiennent des données personnelles : ils ne se versionnent jamais.
