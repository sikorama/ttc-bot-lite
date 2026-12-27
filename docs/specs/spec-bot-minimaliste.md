# Spec : bot minimaliste de The Tangerine Club

## Problem Statement

La chaîne The Tangerine Club s'appuyait sur TheTangerineBot, un bot Meteor multi-chaînes devenu trop lourd (site web, quiz, radio, traduction, MongoDB, géocodage sur un PostgreSQL distant) et qui n'est plus en service. Le propriétaire de la chaîne n'a plus rien pour accueillir les viewers, retenir d'où ils viennent, recommander les autres streamers ni garder la trace des soutiens. Il doit reconstituer à la main qui a soutenu la chaîne et qui était présent pour écrire ses remerciements, et ses statistiques ne peuvent plus être interrogées.

## Solution

Un bot Twitch minimaliste, pour la seule chaîne The Tangerine Club, en un seul processus Node qui détient une base SQLite :

- il enregistre la localisation des viewers (`!from`), répond à `!where`, `!closest` et `!forget` pendant les streams, avec un géocodage local ;
- il salue les viewers avec des lignes de salutation personnelles ou de langue, et fait les shoutouts sur `!so` ou sur raid ;
- il détecte les streams, enregistre les présences et les soutiens (sub, resub, gift, bits, tip), ainsi que les raids ;
- il publie automatiquement sur Discord un compte rendu de stream après la fin de chaque stream ;
- il se pilote par un serveur MCP embarqué (voir ADR 0001) : statistiques en SQL en lecture seule, interrupteurs, lignes de salutation, rédaction puis publication des remerciements et du classement mensuel.

Les réponses aux viewers qui s'adressent au bot, leurs tables, leurs outils MCP et les lignes de salutation d'un scénario temporaire sont décrits dans la spec des scénarios et de la console. Le choix de la ligne de salutation (part des lignes personnelles, de scénario et de langue, plages horaires selon l'heure locale du viewer) est décrit dans `spec-salutations-heure-locale.md`.

## User Stories

### Localisation

1. En tant que viewer, je veux déclarer ma localisation avec `!from <ville>, <pays>`, pour que la chaîne sache d'où je regarde.
2. En tant que viewer, je veux pouvoir écrire `!from <pays>` ou `!from <ville>` seuls, pour ne pas avoir à donner plus de précision que je ne le souhaite ; un mot seul qui est un nom de pays se lit comme le pays.
3. En tant que viewer, je veux que `!from` ne produise aucune réponse dans le chat, pour que ma localisation ne soit pas affichée publiquement.
4. En tant que viewer, je veux que `!from` soit pris en compte même hors stream, pour pouvoir me déclarer à tout moment.
5. En tant que viewer, je veux qu'un nouveau `!from` remplace ma localisation précédente, pour pouvoir la corriger après un déménagement.
6. En tant que mod, je veux pouvoir écrire `!from @viewer <lieu>`, pour enregistrer la localisation d'un viewer qui l'a donnée autrement.
7. En tant que viewer, je ne veux pas pouvoir déclarer la localisation de quelqu'un d'autre, pour qu'aucun viewer ne puisse en usurper un autre.
8. En tant que viewer, je veux que `!where` me rappelle, pendant un stream, la localisation enregistrée, avec l'indication de `!forget` et de `!from` pour la changer.
9. En tant que viewer sans localisation, je veux que `!where` m'explique comment utiliser `!from`, pour savoir quoi faire.
10. En tant que viewer, je veux que `!closest` (ou ses alias `!neighbour` et `!neighbor`, repris de l'ancien bot) me donne les viewers localisés les plus proches de moi (au plus 5, dans un rayon de 500 km), pour découvrir mes voisins dans la communauté.
11. En tant que viewer sans voisin dans le rayon, je veux que `!closest` me le dise, plutôt que de ne rien répondre.
12. En tant que viewer, je veux que `!forget` efface ma localisation et me le confirme, pour retirer ces informations quand je le souhaite.
13. En tant que viewer, je veux que `!where`, `!closest` et `!forget` répondent en anglais, pour que tout le chat comprenne.
14. En tant que propriétaire, je veux que `!where`, `!closest` et `!forget` soient ignorés hors stream, pour que le bot ne parle pas dans un chat inactif.
15. En tant que propriétaire, je veux que le géocodage se fasse localement sur la base *simplemaps worldcities basic* (avec population) importée dans SQLite, pour ne dépendre d'aucun service distant.
16. En tant que viewer dont le lieu n'est pas reconnu, je veux que ma déclaration soit tout de même conservée telle que je l'ai écrite, pour qu'elle puisse être corrigée sans que j'aie à la répéter.
17. En tant que viewer, je veux que la localisation reste attachée à mon identifiant Twitch, pour la garder si je change de login ou de nom affiché.

### Salutations

18. En tant que viewer, je veux être salué par le bot quand j'arrive, sans que ce soit immédiat ni systématique (`spec-salutations-retardees.md`), pour me sentir accueilli.
19. En tant que viewer, je ne veux pas être salué plus d'une fois toutes les 8 heures, pour que le bot ne devienne pas envahissant.
20. En tant que viewer avec une ligne de salutation personnelle, je veux être salué le plus souvent avec une de mes lignes, pour un accueil qui me ressemble.
21. En tant que viewer sans ligne personnelle, je veux être salué par une ligne de la langue du pays de ma localisation, pour être accueilli dans ma langue.
22. En tant que viewer sans localisation ou d'un pays sans ligne de langue, je veux être salué par une ligne anglaise.
23. En tant que propriétaire, je veux que les lignes de salutation acceptent les variables `#name` (nom affiché du viewer, sans `@`), `#atname` (mention du viewer, `@Nom`), `#icon` (émoticône au hasard), `#follow` (invitation au follow au hasard) et `#twitch` (lien de la chaîne du viewer), pour varier les messages.
24. En tant que viewer, je veux que les salutations soient envoyées par une file qui les espace d'au moins 10 secondes, pour que plusieurs arrivées simultanées n'inondent pas le chat.
25. En tant que propriétaire, je veux pouvoir couper toutes les salutations par un interrupteur, pour un stream où je n'en veux pas.
26. En tant que propriétaire, je veux un interrupteur distinct pour les salutations hors stream, pour décider si le bot salue quand la chaîne n'est pas en direct.
27. En tant que propriétaire, je veux que le bot ignore les autres bots (liste modifiable), pour qu'ils ne soient ni salués, ni comptés présents, ni classés.
28. En tant que propriétaire, je veux ajouter, lister et supprimer les lignes de salutation (personnelles ou de langue) via le MCP, pour les gérer sans toucher à la base.

### Shoutouts

29. En tant que mod, je veux écrire `!so @streamer` (ou `!so streamer`, sans `@`) pour que le bot recommande la chaîne de ce streamer dans le chat.
30. En tant que viewer, je ne veux pas pouvoir déclencher de shoutout, pour que `!so` reste réservé aux mods.
31. En tant que streamer qui raide la chaîne, je veux recevoir automatiquement un shoutout, pour être remercié de mon raid.
32. En tant que propriétaire, je veux que le shoutout donne toujours le lien de la chaîne : une ligne de salutation personnelle du streamer qui contient la variable `#twitch`, remplacée par ce lien, et sinon une ligne de shoutout, commune à `!so` et au raid, jamais la même deux fois de suite ; `#name` y donne le nom affiché du streamer, sans `@`, quand le bot l'a déjà vu, sinon le login tapé, et `#atname` sa mention.
33. En tant que propriétaire, je veux deux interrupteurs, l'un pour le shoutout sur `!so` et l'autre pour le shoutout sur raid, pour les activer séparément.
34. En tant que propriétaire, je veux que chaque raid soit enregistré (raider, nombre de viewers, date), pour en tenir compte dans les productions.

### Streams et présences

35. En tant que propriétaire, je veux que le bot détecte le début d'un stream, pour savoir quand compter les présences.
36. En tant que propriétaire, je veux qu'une interruption de moins de 15 minutes ne termine pas le stream, pour qu'une coupure réseau ne le coupe pas en deux.
37. En tant que propriétaire, je veux qu'un stream soit considéré terminé après 15 minutes hors ligne, avec pour heure de fin le dernier moment où il a été vu en ligne.
38. En tant que propriétaire, je veux qu'une observation en ligne arrivant 15 minutes ou plus après la dernière observation en ligne (sondeur muet, bot suspendu) ferme le stream ouvert et en ouvre un nouveau, pour que deux diffusions ne soient pas confondues.
39. En tant que viewer, je veux être compté présent à un stream dès mon premier message pendant ce stream, pour figurer dans les comptes rendus et le classement.
40. En tant que propriétaire, je veux que la présence garde l'heure du premier message et le nombre de messages, mais pas leur texte, pour ne conserver que le nécessaire ; seul le texte des interpellations est conservé, 30 jours (spec des scénarios et de la console).
41. En tant que propriétaire, je veux qu'aucun message hors stream ne produise de présence.
42. En tant que propriétaire, je veux qu'un redémarrage du bot pendant un stream le rattache au stream en cours plutôt que d'en ouvrir un nouveau, quand la coupure dure moins de 15 minutes.

### Soutiens

43. En tant que propriétaire, je veux que chaque sub et resub soit enregistré avec sa date, son viewer, son niveau et, pour un resub, le nombre de mois cumulés. Un sub offert ou Prime que le viewer prolonge à ses frais compte comme un sub (sans niveau si Twitch ne le donne pas).
44. En tant que propriétaire, je veux que chaque gift soit enregistré au nom du donateur, avec le nombre de subs offerts, pour remercier celui qui a donné.
45. En tant que propriétaire, je veux qu'un lot de gifts (« X a offert N subs ») ne soit compté qu'une fois et non une fois par destinataire, pour que les totaux soient justes.
46. En tant que propriétaire, je veux que les gifts anonymes soient enregistrés comme tels, pour qu'ils apparaissent dans les totaux sans être attribués.
47. En tant que propriétaire, je veux que les bits soient enregistrés avec leur montant.
48. En tant que propriétaire, je veux que les tips StreamElements annoncés dans le chat soient enregistrés avec leur donateur et leur montant.
49. En tant que propriétaire, je veux que les soutiens soient enregistrés même hors stream, pour n'en perdre aucun.
50. En tant que propriétaire, je veux que toutes les données (soutiens, présences, raids, streams) soient datées et filtrables par période, pour pouvoir plus tard ajouter une purge et construire toute production comme une requête sur une période.

### Productions

51. En tant que propriétaire, je veux qu'un compte rendu de stream soit publié automatiquement sur Discord à la fin de chaque stream, avec ses soutiens (du début du stream à sa fermeture, délai de 15 minutes compris), ses raids et ses présences.
52. En tant que propriétaire, je veux qu'un stream sans soutien ni présence produise tout de même un compte rendu court, pour savoir que le bot l'a vu.
53. En tant que propriétaire, je veux obtenir via le MCP les soutiens et les mods (sans le broadcaster) depuis la fin de la période du dernier remerciement publié, pour en rédiger un nouveau.
54. En tant que propriétaire, je veux relire et modifier le remerciement rédigé avant qu'il soit publié, pour rester l'auteur de ce qui sort au nom de la chaîne.
55. En tant que propriétaire, je veux publier le remerciement relu sur Discord via un outil MCP qui enregistre sa date et sa période, pour que le suivant commence à la fin de cette période.
56. En tant que propriétaire, je veux obtenir via le MCP le classement mensuel d'un mois calendaire, par catégorie de soutien et par nombre de streams avec présence.
57. En tant que propriétaire, je veux publier le classement mensuel relu sur Discord via un outil MCP.

### Pilotage par le MCP

58. En tant que propriétaire, je veux interroger les statistiques par un outil SQL en lecture seule, pour poser n'importe quelle question sur les données sans outil dédié.
59. En tant que propriétaire, je veux que l'outil SQL refuse toute écriture, pour qu'une requête ne puisse pas abîmer la base.
60. En tant que propriétaire, je veux lire et basculer les interrupteurs via le MCP.
61. En tant que propriétaire, je veux gérer la liste des bots ignorés via le MCP.
62. En tant que propriétaire, je veux modifier ou effacer la localisation d'un viewer via le MCP, pour corriger un lieu mal reconnu.
63. En tant que propriétaire, je veux remettre à zéro le délai de salutation d'un viewer via le MCP, pour qu'il soit salué de nouveau.
64. En tant que propriétaire, je veux que le MCP n'écoute que sur `127.0.0.1` et exige un jeton bearer, pour qu'il ne soit atteignable que par un tunnel SSH, jeton en main.
65. En tant que propriétaire, je veux que toute écriture des données du bot passe par un outil MCP du bot, pour n'avoir qu'une seule porte d'administration ; seules les villes de référence s'importent à part (voir 69).

### Exploitation

66. En tant que propriétaire, je veux que le bot réutilise les secrets Twitch existants et lise sa configuration (secrets, webhook Discord, jeton MCP, port) dans l'environnement.
67. En tant que propriétaire, je veux que le bot se lance avec Node 22+ directement sur les sources TypeScript, sans étape de build.
68. En tant que propriétaire, je veux que le bot se reconnecte au chat après une coupure sans perdre l'état du stream en cours.
69. En tant que propriétaire, je veux importer *worldcities* (simplemaps basic) dans la base par une commande ponctuelle, lancée à l'installation bot arrêté, pour installer le géocodage.

## Implementation Decisions

- **Reprise du code de l'ancien bot, sans Meteor.** La logique pure de TheTangerineBot est reprise en TypeScript dans le cœur. Cela comprend :
  - le remplacement des variables de salutation, les listes d'émoticônes et de phrases de follow, la table pays → langue et les lignes de langue par défaut ;
  - l'assainissement de l'entrée de `!from` et son découpage en ville et pays, le calcul des voisins ;
  - la lecture des tags tmi.js des événements de sub, gift, bits et raid, et le motif des tips StreamElements.
  
  Rien n'est repris de ce qui dépend de Meteor, de MongoDB ou de PostgreSQL : collections, méthodes, publications, rôles, client web. Tout passe par la base SQLite et les ports du cœur.
- **Un seul processus, une seule base.** Le bot détient la base SQLite (better-sqlite3) et l'état du live ; le MCP est servi par ce même processus (ADR 0001). Aucune autre porte d'écriture des données du bot ; l'import des villes (`npm run import-cities`) est une commande d'installation, lancée bot arrêté.
- **Cœur du bot et adaptateurs.** Le module central, le « cœur », reçoit des événements normalisés et agit au travers de ports. Il est construit avec :
  - une horloge (heure courante, minuteries) ;
  - un port d'envoi au chat ;
  - un port d'envoi Discord (webhook) ;
  - une base SQLite (fichier en production, en mémoire dans les tests).
  
  Il expose deux entrées : une pour traiter un événement, une pour appeler un outil MCP par son nom avec ses arguments. Les adaptateurs restent minces : tmi.js traduit les messages IRC et leurs tags en événements ; un sondeur Helix (une fois par minute) produit des observations en ligne ou hors ligne ; le serveur MCP Streamable HTTP vérifie le jeton puis délègue à l'entrée des outils.
- **Événements normalisés** : message de chat (id Twitch, login, nom affiché, badges mod ou broadcaster, texte), sub, resub, gift (donateur ou anonyme, nombre de subs, lot ou unité), bits, raid (raider, nombre de viewers), observation du stream (en ligne ou hors ligne, avec l'heure). Le tip StreamElements est reconnu dans le cœur, à partir d'un message du compte `streamelements` qui correspond au motif d'annonce.
- **Identité** : un viewer est identifié par son id Twitch ; le login et le nom affiché sont mis à jour à chaque message. Un login tapé (outil MCP, `!from @login`, `!so`) désigne, sans tenir compte de la casse ni du `@`, le viewer vu le plus récemment sous ce login ; il en va de même du donateur d'un tip.
- **Mods** : le statut de mod vient des badges du dernier message (moderator ou broadcaster) et est retenu par viewer, avec le fait d'être le broadcaster. Il donne les droits de mod (`!so`, `!from @viewer`), au broadcaster comme aux modérateurs ; les mods des remerciements excluent le broadcaster.
- **Bots ignorés** : liste en base, avec des valeurs par défaut (streamelements, songlistbot, nightbot, streamlabs) ; un message d'un bot ignoré ne produit ni salutation, ni présence, ni commande, et ses soutiens ne comptent dans aucune production. Le compte `streamelements` reste lu pour détecter les tips.
- **Machine à états du stream** : hors stream, puis en ligne (stream ouvert), puis hors ligne depuis moins de 15 minutes (stream toujours ouvert), puis fermé. Le stream fermé prend pour fin la dernière observation en ligne, et garde le moment de sa fermeture. Sa fermeture déclenche le compte rendu. Une observation en ligne qui arrive 15 minutes ou plus après la dernière observation en ligne ferme le stream ouvert et en ouvre un nouveau. Au démarrage, un stream resté ouvert en base est repris si la reprise intervient moins de 15 minutes après sa dernière observation en ligne ; sinon, il est fermé.
- **Schéma** (tables principales, toutes datées) : viewers, localisations, villes (*worldcities*), lignes de salutation (personnelles ou de langue), lignes de shoutout, dernières salutations, streams, présences (stream, viewer, premier message, nombre de messages), soutiens (type parmi sub, resub, gift, bits, tip ; viewer ou anonyme ; quantité ; montant ; mois cumulés ; niveau), raids, réglages (interrupteurs, bots ignorés), productions publiées (type, période couverte, date de publication, texte). Les migrations s'appliquent au démarrage.
- **Géocodage** : la source est le fichier *simplemaps worldcities basic* (ville, nom ASCII, coordonnées, région, pays, code ISO, population ; licence CC BY 4.0, attribution dans le README). On découpe l'entrée en ville et pays, puis on cherche :
  - d'abord le couple ville et pays ;
  - puis la ville seule : la plus peuplée de ce nom, tous pays confondus ;
  - puis le pays seul, retenu avec son code mais sans coordonnées.

  Un mot seul qui est un nom ou un code de pays (« USA », « Luxembourg ») se lit comme le pays : la ville de ce nom n'est cherchée que dans ce pays, et à défaut le pays est retenu sans coordonnées. Les noms absents du fichier `UK`, `England`, `Scotland`, `Wales` et `Northern Ireland` désignent le Royaume-Uni (`GB`) ; `New Jersey`, `New Mexico` et `New England`, les États-Unis (`US`) ; quelques noms courants (`South Korea`, `Czech Republic`, `Bahamas`…), le pays que le fichier nomme autrement.

  Sans virgule, un texte de plusieurs mots qui n'est ni un pays ni une ville est relu avec ses derniers mots comme pays et le reste comme ville (« paris france », « munich - germany »). Si la ville est inconnue dans ce pays, le pays seul est retenu, sauf quand il peut s'agir d'un État américain : un code ISO autre que `USA` (« los angeles ca »), ou `Georgia` (« atlanta georgia »). Avec un code qui est aussi celui d'un État américain, la ville n'est retenue que si aucune ville américaine du même nom n'est plus peuplée (« toronto ca », mais pas « richmond ca »).

  Une région (colonne `admin_name` du fichier) départage les villes du même nom, par son nom ou, pour les États-Unis et le Brésil, par son code (« austin mn usa », « Paris, Texas », « texas austin ») ; les codes du Canada sont reconnus aussi. Un pays qui a la ville passe avant une région (« Toronto, CA »). Seule, une région donne son pays s'il s'agit d'un État américain, ou si un seul pays a une région de ce nom et que ce pays fait partie d'une courte liste : ailleurs, trop de régions sont des mots courants (« swimming pool » n'est pas au Congo). Après une virgule, cette liste ne s'applique pas. Le nom d'un État américain désigne l'État, pas une ville du même nom, sauf New York et Washington. Le pays peut aussi venir en premier (« france, lyon », « usa/tennessee/jackson »). Les noms de pays sont reconnus en allemand, français, espagnol, portugais, italien et néerlandais (« deutschland »), sauf si une ville porte ce nom. Une commande `!show` collée au lieu est retirée.

  Le texte brut est toujours conservé tel que saisi, accents compris ; la recherche ignore accents et casse. Les coordonnées et le code pays restent vides si rien n'est trouvé, et un viewer sans coordonnées n'apparaît pas dans `!closest`. Le pays de la localisation choisit la langue de la ligne de salutation, par une table pays → langue reprise de l'ancien bot.
- **`!closest`** : au plus 5 autres viewers localisés, dans un rayon de 500 km, triés par distance (haversine calculée en TypeScript). Les alias `!neighbour` et `!neighbor` de l'ancien bot font la même chose.
- **Salutations** : délai de 8 h par viewer, compté à partir de la salutation effectivement envoyée ; une file envoie au plus un message toutes les 10 s ; attente et tirage au sort : voir `spec-salutations-retardees.md` ; choix de la ligne et plages horaires : voir `spec-salutations-heure-locale.md`. Les variables (`#name`, `#atname`, `#icon`, `#follow`, `#twitch`) sont remplacées au moment de l'envoi, `#atname` avant `#name` ; `#name` donne le nom sans `@` et `#atname` la mention, comme dans l'ancien bot ; `#twitch` donne le lien de la chaîne du viewer salué, ou du streamer d'un shoutout.
- **Shoutouts** : `!so` accepte le login avec ou sans `@`. Un shoutout ne lance pas le délai de 8 h, mais la salutation du streamer dans les 8 heures qui suivent écarte la ligne personnelle qu'il a utilisée ; s'il n'en reste pas, le streamer est salué comme un viewer sans ligne personnelle.
- **Interrupteurs** : salutations, salutations hors stream, shoutout `!so`, shoutout raid, réponses automatiques ; stockés en base, lisibles et modifiables par le MCP.
- **Outils MCP** (contrats fixes, sauf l'outil SQL) :
  - requête SQL en lecture seule (`query_sql`) : connexion SQLite ouverte en lecture seule, une seule instruction, nombre de lignes limité ;
  - lecture et bascule des interrupteurs (`get_switches`, `set_switch`) ;
  - lignes de salutation : lister, ajouter, supprimer (`list_salutation_lines`, `add_salutation_line`, `delete_salutation_line`) ;
  - lignes de shoutout : lister, ajouter, supprimer (`list_shoutout_lines`, `add_shoutout_line`, `delete_shoutout_line`) ; une ligne sans `#twitch` et la suppression de la dernière sont refusées ;
  - bots ignorés : lister, ajouter, retirer (`list_ignored_bots`, `add_ignored_bot`, `remove_ignored_bot`) ;
  - localisation d'un viewer : modifier, effacer (`set_viewer_localisation`, `clear_viewer_localisation`) ; chercher à nouveau toutes celles qui n'ont pas de ville, en gardant le pays déjà trouvé si aucune ville ne l'est (`retry_localisations`) ;
  - délai de salutation d'un viewer : remettre à zéro (`reset_salutation_delay`) ;
  - données du prochain remerciement (`get_thanks_data`) : soutiens et mods depuis la fin de la période du dernier remerciement publié ;
  - classement d'un mois donné (`get_monthly_ranking`) ;
  - publication d'un texte relu sur Discord, remerciement ou classement (`publish_production`), qui l'enregistre parmi les productions publiées avec sa période.
  
  La rédaction est faite par le client MCP ; le bot ne fait que fournir les données et publier.
- **Périodes** : toute production compte les soutiens sur une période semi-ouverte [début, fin) ; un remerciement commence à la fin de la période du précédent. Remerciement, classement mensuel et compte rendu agrègent les soutiens de la même façon : par type et par viewer, gifts anonymes ensemble, bots ignorés et subs que Twitch (compte `twitch`) ajoute à un lot exclus. Le remerciement reçoit en plus les soutiens YouTube (`spec-soutiens-youtube.md`).
- **Classement mensuel** : les mois calendaires sont comptés en UTC, bien que la chaîne soit à l'heure du Brésil (BRT, UTC−3), et un stream compte pour le mois où il a commencé. Les gifts anonymes n'y sont pas classés.
- **Compte rendu de stream** : texte construit par le cœur (titre « Stream summary, <date> (<durée>) », soutiens par type et par viewer avec le total de chaque type, les plus gros ou les plus anciens d'abord, gifts anonymes, raids reçus, nombre de présents sans leurs noms), envoyé par le port Discord ; titres en gras, pseudos échappés. Si Discord le refuse, il est renvoyé toutes les 10 minutes pendant 3 heures, sans répéter le début déjà posté d'un texte long, tant que le bot n'est pas redémarré. Les soutiens comptés vont du début du stream au moment de sa fermeture, délai de 15 minutes compris ; les raids et les présences sont ceux rattachés au stream.
- **Contrôle des gifts** : la table `gift_notices` garde les tags IRC de chaque gift, tant que la règle des lots (gifts d'un lot reconnus par l'identifiant du lot, gift anonyme au nom de `ananonymousgifter`) n'a pas été vérifiée à la main sur de vrais gifts.
- **Configuration** : variables d'environnement pour les secrets Twitch, la chaîne, le webhook Discord, le jeton MCP, le port MCP et le chemin de la base.
- **Langue** : les réponses du bot dans le chat sont en anglais ; les comptes rendus et les productions sont en anglais par défaut, en suivant le modèle de remerciement fourni au cadrage.

## Testing Decisions

- **Un seul point de test : le cœur du bot.** Chaque test construit le cœur avec une horloge contrôlable, un faux chat et un faux Discord qui capturent ce qui est envoyé, et une base SQLite en mémoire (avec un extrait de *worldcities* en fixture). Le test envoie des événements normalisés, fait avancer l'horloge et appelle les outils MCP par leur nom.
- **Ce qu'on vérifie** : uniquement le comportement observable, c'est-à-dire les messages envoyés au chat (contenu, ordre, espacement), les messages Discord et les résultats des outils MCP. Pour les données enregistrées, on passe par l'outil SQL en lecture seule ou par les outils de production, pas par des appels internes. Pas d'assertion sur la structure interne ni sur des fonctions privées.
- **Cas à couvrir en priorité** : la machine à états du stream (coupures de moins et de plus de 15 minutes, redémarrage), le délai de 8 h et la file de 10 s des salutations, le choix de la ligne de salutation (personnelle, de langue, anglaise), le décompte des gifts (lot compté une fois, anonymes), la reconnaissance des tips, `!from` silencieux et le `!from @viewer` d'un mod, les commandes ignorées hors stream, les bots ignorés, le refus d'écrire par l'outil SQL, et la période « depuis le dernier remerciement ».
- **Adaptateurs** (tmi.js, sondeur Helix, serveur HTTP du MCP avec jeton et écoute locale) : non testés automatiquement, vérifiés à la main contre la vraie chaîne.
- **Outillage** : le lanceur de tests intégré à Node (`node:test`), sur les sources TypeScript exécutées directement.

## Out of Scope

- Import des anciennes données MongoDB (localisations, lignes de salutation des streamers) : voir `spec-import-mongo.md`.
- Merch et tips hors Twitch saisis à la main.
- Décorations personnelles du remerciement (mise en forme propre à certains viewers).
- Purge des anciennes données : les données sont datées pour qu'elle puisse être ajoutée plus tard.
- Tout ce que faisait l'ancien bot en plus : site web, carte, quiz, radio, traduction, multi-chaînes, équipes, bannissements, commandes personnalisées.
- Exposition publique du MCP derrière un reverse proxy (possible plus tard sans changer le bot, voir ADR 0001).

## Further Notes

- Vocabulaire : celui de `GLOSSARY.md` (viewer, mod, localisation, stream, présence, soutien, gift, salutation, ligne de salutation, shoutout, compte rendu de stream, remerciement, classement mensuel). Le code suit ces termes, en anglais pour les identifiants, sans reprendre les termes de la colonne _Avoid_.
- Valeurs reprises de l'ancien bot à l'implémentation, sans changer le comportement décrit : le motif de l'annonce de tip StreamElements, les listes d'émoticônes et de phrases de follow.
- Le statut de mod se lit dans les badges du chat : un mod qui n'a pas écrit depuis le dernier remerciement n'y figure donc pas.
