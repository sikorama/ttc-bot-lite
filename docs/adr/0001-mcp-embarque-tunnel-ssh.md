---
status: accepted
---

# Le MCP est embarqué dans le bot et atteint par tunnel SSH

Le pilotage du bot (requêtes de statistiques, interrupteurs, lignes de salutation, publication des remerciements) passe par un serveur MCP en Streamable HTTP exposé par le processus du bot lui-même, en écoute sur `127.0.0.1` seulement et protégé par un jeton bearer ; depuis la machine du propriétaire, on l'atteint par un tunnel SSH (`ssh -L`). Un seul processus détient la base SQLite et l'état du live, il n'y a pas d'API à maintenir en double, et aucun port n'est exposé publiquement : il faut à la fois la clé SSH et le jeton.

## Considered Options

- **Serveur MCP stdio local relayant une API HTTP du bot** : deux composants et deux interfaces à faire évoluer ensemble, pour le même résultat.
- **Endpoint MCP public derrière un reverse proxy HTTPS** (le domaine existe) : possible plus tard sans changer le bot, mais le jeton deviendrait la seule barrière face à Internet.

## Consequences

- Le bot doit tourner pour interroger les statistiques par le MCP ; l'outil SQL en lecture seule passe par lui.
- Des commandes ponctuelles peuvent lire la base en lecture seule, ou un outil MCP de lecture, pour produire des fichiers (les cartes des viewers avec `render-images`, la sauvegarde) : elles n'écrivent rien en base et ne publient rien.
- Toute action d'écriture est un outil MCP du bot : pas de seconde porte d'administration (CLI, web).
- Les données de référence (les villes simplemaps du géocodage) s'importent à part, par une commande lancée à l'installation, bot arrêté ; seules les données propres au bot passent par le MCP.
