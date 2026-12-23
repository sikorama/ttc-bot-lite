# Spec : import de l'archive Mongo de l'ancien bot

> Import à usage unique, déjà fait. Le script est gardé dans `archive/import-mongo/`, sans ses tests ni sa commande npm.

## Problem Statement

Le bot de The Tangerine Club démarre sur une base vide, alors que l'ancien bot TheTangerineBot a accumulé pendant des années les localisations déclarées par les viewers et les lignes de salutation personnelles écrites pour eux. Le propriétaire a retrouvé une archive `mongodump` de cette base, mais rien ne permet de la reprendre : l'archive identifie les viewers par leur login, alors que le bot les identifie par leur identifiant Twitch, et le format comme le vocabulaire des variables de salutation diffèrent. Sans import, les viewers fidèles ne sont plus salués avec leur ligne personnelle et doivent redéclarer leur localisation.

Par ailleurs, les variables de salutation du bot ont changé de sens par rapport à l'ancien bot : `#name` y donne une mention (`@Nom`), alors que dans l'ancien bot il donnait le nom sans `@`, la mention s'écrivant `#atname`. Les lignes reprises de l'ancien bot, y compris les lignes de langue par défaut, ne rendent donc plus comme avant.

## Solution

Une commande ponctuelle importe, une seule fois, depuis l'archive de l'ancien bot :

- les **localisations** de tous les viewers dont le login a pu être traduit en identifiant Twitch, re-géocodées comme un `!from` ;
- les **lignes de salutation personnelles** actives destinées à la chaîne, et les **lignes de langue** qui manquent au bot.

La traduction login → identifiant Twitch est faite à l'avance, hors du bot, et fournie à la commande sous forme d'un fichier de correspondance. La commande s'exécute sur une base neuve, refuse une base déjà remplie, et affiche un bilan. Le fichier de base obtenu remplace ensuite celui du serveur.

Le bot revient à la convention de l'ancien bot pour les variables : `#name` donne le nom affiché sans `@`, et une nouvelle variable `#atname` donne la mention. Les lignes importées rendent ainsi comme avant.

## User Stories

### Exécution de l'import

1. En tant que propriétaire, je veux importer l'archive `mongodump` de l'ancien bot par une seule commande, en lui donnant l'archive et le fichier de correspondance des logins, pour retrouver les données utiles de l'ancien bot sans manipulation à la main.
2. En tant que propriétaire, je veux que la commande écrive dans la base désignée par `DATABASE_PATH` (même défaut que le bot), pour préparer la base qui remplacera celle du serveur.
3. En tant que propriétaire, je veux que la commande crée le schéma au besoin, comme l'import des villes, pour pouvoir partir d'un fichier inexistant.
4. En tant que propriétaire, je veux que la commande refuse de s'exécuter, sans rien écrire, si la base contient déjà des localisations ou des lignes de salutation personnelles, pour ne jamais importer deux fois ni écraser des données.
5. En tant que propriétaire, je veux que la commande refuse de s'exécuter, sans rien écrire, si la table des villes est vide, pour que les localisations ne soient pas importées sans géocodage.
6. En tant que propriétaire, je veux que l'import soit tout ou rien, pour qu'une erreur au milieu (archive tronquée, fichier de correspondance illisible) ne laisse pas une base à moitié remplie.
7. En tant que propriétaire, je veux un bilan chiffré en fin d'import (localisations importées, abandonnées faute d'identifiant, écartées comme trop courtes, doublons écartés, viewers créés, lignes personnelles importées et écartées, lignes de langue ajoutées et déjà présentes), pour vérifier que l'import a fait ce que j'attendais.
8. En tant que propriétaire, je veux un message d'usage clair si un argument manque ou si un fichier est introuvable, pour corriger l'appel sans lire le code.

### Localisations

9. En tant que propriétaire, je veux que les localisations de tous les viewers de l'archive soient importées, quelle que soit la chaîne de l'ancien bot où ils les ont déclarées, pour que les viewers venus d'autres chaînes soient aussi reconnus.
10. En tant que propriétaire, je veux que le refus de la carte de l'ancien bot (`allow`) soit ignoré, parce qu'il n'y a plus de carte publique.
11. En tant que viewer, je veux que ma localisation d'avant soit re-géocodée à partir du texte que j'avais tapé, exactement comme un `!from`, pour que `!where`, `!closest` et la langue de ma salutation se comportent comme si je venais de la redéclarer.
12. En tant que viewer, je veux que la date de ma déclaration d'origine soit conservée, pour que ma localisation ne paraisse pas récente.
13. En tant que propriétaire, je veux que la localisation d'un login absent du fichier de correspondance, ou marqué introuvable, soit abandonnée et comptée dans le bilan, parce qu'un compte disparu ne peut pas être rattaché à un viewer.
14. En tant que propriétaire, je veux que, pour un login présent plusieurs fois dans l'archive, seule la déclaration la plus récente soit importée, pour ne garder qu'une localisation par viewer.
15. En tant que propriétaire, je veux que les logins de l'archive soient comparés sans tenir compte de la casse, comme partout dans le bot, pour que `Erin_` et `erin_` désignent le même viewer.
16. En tant que propriétaire, je veux qu'un viewer soit créé pour chaque localisation importée, avec le login et le nom affiché actuels donnés par le fichier de correspondance et la date de la déclaration comme première et dernière apparition, pour que la localisation soit rattachée à un viewer connu.
17. En tant que viewer importé, je veux être reconnu à mon premier message par mon identifiant Twitch, avec mon login et mon nom affiché mis à jour, pour retrouver ma localisation même si j'ai changé de nom affiché.
18. En tant que mod, je veux pouvoir viser un viewer importé avec `!from @login`, pour corriger sa localisation avant même qu'il ait reparlé.

### Lignes de salutation personnelles

19. En tant que viewer qui avait une ligne personnelle, je veux être salué avec elle par le nouveau bot, pour retrouver l'accueil que la chaîne m'avait réservé.
20. En tant que propriétaire, je veux que seules les lignes actives soient importées, pour ne pas réactiver des lignes que j'avais désactivées.
21. En tant que propriétaire, je veux que seules les lignes sans chaîne ou destinées à The Tangerine Club soient importées, pour ne pas reprendre les lignes écrites pour d'autres chaînes ni celles qui excluaient la chaîne.
22. En tant que propriétaire, je veux que les lignes personnelles restent rattachées au login, comme les lignes ajoutées par le MCP, pour que les shoutouts d'un streamer connu seulement par son login les trouvent aussi.
23. En tant que propriétaire, je veux que la variable `#nickname` de l'ancien bot soit convertie en `#name`, qui a le même sens, pour que le bot n'ait pas de synonyme.
24. En tant que propriétaire, je veux que les autres variables (`#name`, `#atname`, `#icon`, `#twitch`, `#follow`) soient gardées telles quelles, et que les textes comme `#34` (numéros d'épisode) ne soient pas touchés, pour que les lignes rendent comme dans l'ancien bot.
25. En tant que propriétaire, je veux que les espaces autour du texte d'une ligne soient retirés, comme pour une ligne ajoutée par le MCP, et qu'une ligne vide après nettoyage soit écartée.
26. En tant que propriétaire, je veux retrouver les lignes importées dans `list_salutation_lines`, et pouvoir les supprimer avec `delete_salutation_line`, pour les gérer comme les autres.

### Lignes de langue

27. En tant que viewer d'un pays dont la langue n'avait pas de lignes (italien, japonais, turc), je veux être salué dans ma langue grâce aux lignes de langue de l'ancien bot.
28. En tant que propriétaire, je veux que seules les lignes de langue absentes du bot soient ajoutées (même texte après conversion des variables), pour ne pas doubler les lignes par défaut, qui viennent déjà de l'ancien bot.
29. En tant que propriétaire, je veux que les lignes de langue importées suivent les mêmes règles que les lignes personnelles (lignes actives, conversion de `#nickname`, nettoyage), pour un traitement uniforme.

### Données non reprises

30. En tant que propriétaire, je veux que les soutiens, les streams, les raids, les statistiques, les listes de bannissement et la configuration de l'ancien site ne soient pas importés, parce qu'ils sont incomplets, inutiles pour la chaîne ou propres à l'ancien site.

### Variables de salutation

31. En tant que propriétaire, je veux que `#name` donne le nom affiché du viewer sans `@`, comme dans l'ancien bot, pour que les lignes reprises rendent comme avant.
32. En tant que propriétaire, je veux une variable `#atname` qui donne la mention du viewer (`@Nom`), pour pouvoir notifier le viewer quand une ligne le demande.
33. En tant que propriétaire, je veux que `#atname` soit remplacé avant `#name` et ne soit jamais lu comme `#name` suivi de texte, pour que les deux variables coexistent dans une même ligne.
34. En tant que propriétaire, je veux que, dans un shoutout, `#name` donne le nom affiché du streamer sans `@` (ou le login tapé si le bot ne l'a jamais vu) et `#atname` sa mention, pour une règle unique entre salutations et shoutouts.
35. En tant que propriétaire, je veux que la description de l'outil MCP d'ajout de ligne de salutation liste `#name` et `#atname` avec leur sens, pour que l'agent qui pilote le bot écrive des lignes correctes.
36. En tant que propriétaire, je veux que les lignes de langue par défaut gardent leur texte (`#name`), et donc rendent le nom sans `@` comme dans l'ancien bot.

## Implementation Decisions

- **Une fonction d'import dans la fonctionnalité, une commande qui l'appelle.** Comme pour l'import des villes : une fonction prend la base, le chemin de l'archive, le chemin du fichier de correspondance et l'heure courante, et rend le bilan ; une commande ponctuelle (script npm, `npm run import-mongo -- <archive> <correspondance>`) ouvre la base de `DATABASE_PATH`, applique les migrations, appelle la fonction et affiche le bilan. Pas d'outil MCP : la commande s'exécute une fois, bot arrêté, hors du serveur.
- **Lecteur d'archive `mongodump --archive`.** Module interne, sans dépendance : il lit le format archive non compressé (nombre magique, prélude, métadonnées des collections jusqu'au terminateur, puis blocs par collection, chacun ouvert par un en-tête d'espace de noms et fermé par un terminateur ; en-tête `EOF` en fin de collection) et décode les documents BSON (types rencontrés : double, chaîne, document, tableau, ObjectId, booléen, date, null, int32, int64). Il rend les documents des collections demandées présentes dans l'archive ; une archive compressée ou invalide est refusée avec un message clair, de même qu'une archive tronquée entre deux blocs : chaque collection annoncée dans les métadonnées doit avoir reçu son en-tête `EOF`. Pas de dépendance au pilote Mongo.
- **Collections lues.** `userloc` (champs `name` = login, `location` = texte tapé, `timestamp` = date de déclaration, en double millisecondes ou en date BSON) et `greetmessages` (`username` = login ou code de langue, `lang` = ligne de langue, `texts[]` avec `txt`, `enabled`, `channel` facultatif). Les autres collections sont ignorées. Une archive qui n'a ni `userloc` ni `greetmessages` est refusée.
- **Fichier de correspondance.** CSV `login,user_id,display_name,status`, produit à l'avance par Helix (jeton d'application, 100 logins par requête). Une ligne n'est utilisée que si `user_id` est présent ; les autres statuts (`introuvable`, `login invalide`) comptent comme abandonnés. Les logins y sont en minuscules. Deux logins peuvent porter le même `user_id` (compte renommé) : la déclaration la plus récente des deux gagne, l'autre compte comme doublon. Un fichier illisible (répertoire, droits) est refusé avec un message clair, sans pile d'appels.
- **Localisations.** Pour chaque login de `userloc` (normalisé comme le bot normalise les logins), on garde le document de `timestamp` le plus récent ; une déclaration datée l'emporte sur une déclaration sans date valide, quel que soit leur ordre, et seule la déclaration retenue, si elle n'a pas de date, est datée de l'heure de l'import. Le texte `location` passe par le même nettoyage et le même seuil que `!from` (même fonction) : un texte que `!from` refuserait est écarté et compté dans le bilan ; si le login a un identifiant, on crée le viewer (identifiant, login et nom affiché de la correspondance, non mod, non broadcaster, première et dernière apparition = date de déclaration), puis la localisation : géocodage du texte `location` par le géocodeur du bot, date de déclaration = `timestamp`. Le géocodage et l'écriture d'une localisation réutilisent le chemin de `!from` en lui passant la date, plutôt que de dupliquer la requête d'insertion. Un texte que le géocodeur ne reconnaît pas est enregistré comme le ferait `!from` (texte brut, sans ville ni coordonnées). La clé étrangère de la localisation vers le viewer est appliquée par SQLite : le viewer est écrit avant. Un viewer déjà présent en base est gardé tel quel (login et nom affiché non mis à jour) et sa localisation est importée.
- **Lignes personnelles.** Documents de `greetmessages` avec `lang` faux et des `texts` : on garde les textes `enabled` vrai dont `channel` est absent, vide ou égal au login de la chaîne servie (`TWITCH_CHANNEL`, `thetangerineclub` par défaut) ; une ligne dont `channel` exclut une chaîne (préfixe `-`, que ce soit `-thetangerineclub` ou `-autrechaine`) est écartée aussi : seuls les textes sans chaîne ou destinés à la chaîne servie sont importés. Conversion de variables : `#nickname` → `#name` ; rien d'autre. Texte nettoyé des espaces ; vide → écarté. Login normalisé ; date d'ajout = heure de l'import.
- **Lignes de langue.** Documents de `greetmessages` avec `lang` vrai : `username` est le code de langue. Mêmes filtres et conversion que les lignes personnelles ; une ligne n'est ajoutée que si le même texte n'existe pas déjà pour cette langue.
- **Garde-fous.** Avant toute écriture : refus si la table des localisations n'est pas vide, si une ligne personnelle existe, ou si la table des villes est vide. Tout l'import se fait dans une seule transaction.
- **Bilan.** Un objet de compteurs : logins de `userloc`, localisations importées, abandonnées faute d'identifiant, écartées comme trop courtes, doublons écartés (déclarations plus anciennes d'un login ou d'un identifiant Twitch), viewers créés, lignes personnelles importées, écartées (désactivées, autre chaîne, vides), logins avec lignes personnelles, lignes de langue ajoutées et déjà présentes. La commande l'affiche.
- **Variables de salutation.** Le remplacement des variables d'une ligne gagne `#atname` (mention `@NomAffiché`), remplacé avant `#name`, qui donne le nom affiché sans `@`. Comme aujourd'hui, une variable est remplacée partout dans la ligne, sans tenir compte de la casse, et `#atname` collé à du texte (`#atnameis`) est remplacé comme dans l'ancien bot. Les salutations et les shoutouts passent par le même remplacement. Les lignes par défaut et la ligne de shoutout par défaut ne changent pas de texte.
- **Spec existante.** Dans `docs/specs/spec-bot-minimaliste.md`, les histoires 23 et 32 et le paragraphe des salutations des décisions décrivent `#name` comme une mention : ils sont mis à jour (`#name` sans `@`, `#atname` mention) dans le même commit que le changement des variables.
- **Exploitation.** Procédure : construire la base ici (migrations, import des villes, import de l'archive), arrêter le bot sur le serveur, remplacer le fichier de base, relancer le bot. Le README décrit la commande et cette procédure ; l'archive et le fichier de correspondance contiennent des données personnelles et ne sont jamais versionnés.

## Testing Decisions

- **Ce qu'est un bon test ici** : il passe par les mêmes portes que l'utilisateur (la fonction d'import, les messages du chat, les outils MCP) et vérifie ce qu'on observe (le texte d'une salutation, la réponse de `!where`, la liste des lignes, le bilan), pas la structure interne du lecteur d'archive ni les requêtes SQL.
- **Import, de bout en bout.** Banc de test existant (bot de test avec horloge et chat simulés) : on importe l'échantillon de villes déjà versionné, on lance la fonction d'import sur une petite archive, puis on observe : un viewer importé est salué avec sa ligne personnelle (variables rendues) à son premier message ; `!where` donne sa localisation re-géocodée ; un viewer d'un pays dont la langue vient d'être ajoutée est salué dans cette langue ; `list_salutation_lines` montre les lignes importées et pas les écartées ; le bilan a les bons compteurs. Cas limites couverts : login absent ou introuvable dans la correspondance, login en double (le plus récent gagne), casse différente, ligne désactivée, ligne d'une autre chaîne et ligne excluant la chaîne, `#nickname` converti et `#34` intact, ligne de langue déjà présente, date de déclaration en double ou en date BSON, déclaration sans date avant ou après une déclaration datée, localisation trop courte pour `!from`, deux logins du même identifiant Twitch, refus sur une base qui a une localisation, une ligne personnelle ou pas de villes (et rien d'écrit), archive invalide, tronquée entre deux blocs ou sans `userloc` ni `greetmessages`, fichier de correspondance illisible (rien d'écrit).
- **Archive de test.** La vraie archive n'est pas versionnée (données personnelles). Un utilitaire de test écrit une archive `mongodump` minimale (BSON) à partir de documents JavaScript, dans le dossier temporaire du test ; le fichier de correspondance de test est écrit de la même façon. Le lecteur d'archive n'a pas de tests à lui : il est couvert par l'import.
- **Variables, par le chat.** Tests existants des salutations et des shoutouts : ceux qui attendent une mention pour `#name` passent à `#atname` ; de nouveaux tests vérifient `#name` sans `@`, `#atname` avec `@`, les deux dans une même ligne, et `#atname` collé à du texte.
- **Prior art** : tests de la localisation (import de l'échantillon de villes puis commandes du chat), tests des salutations et des shoutouts (lignes ajoutées par le MCP puis message du viewer).
- Pendant le développement, ne lancer que les tests touchés (salutations, shoutouts, import) ; la suite complète se propose au commit.

## Out of Scope

- Les soutiens (`subevents`), les streams (`liveevents`), les raids (`raiders`, totaux sans dates), les statistiques mensuelles, les listes de bannissement partagées (`ban`, `autoban`), les comptes, réglages et chaînes de l'ancien site Meteor, les quiz et paroles.
- La traduction login → identifiant Twitch dans le bot : elle est faite une fois, à l'avance ; la commande ne contacte pas Twitch.
- La fusion avec une base déjà remplie : la commande refuse.
- Les archives compressées (`--gzip`) et les dumps en répertoire (`.bson` par collection).
- Une variable sans `@` distincte de `#name` (`#nickname` n'est pas gardé comme synonyme).
- La carte des viewers et le consentement associé.

## Further Notes

- L'archive de l'ancien bot (Mongo 4.4) couvre ~110 chaînes : 9 712 documents `userloc` pour 9 682 logins, dont 7 857 traduits en identifiant Twitch ; 522 lignes personnelles retenues pour 472 logins ; lignes de langue en de, en, es, fr, pt, ru, ja, tr, it.
- L'archive contient aussi des données sensibles de l'ancien site (adresses mail, hashs de mots de passe, URL de webhook) : elle reste hors du dépôt, qui est public.
- Le choix de revenir à `#name` sans `@` suit l'ancien bot, dont toutes les lignes reprises sont écrites ; il change le rendu des lignes de langue par défaut, qui redeviennent celles de l'ancien bot.
