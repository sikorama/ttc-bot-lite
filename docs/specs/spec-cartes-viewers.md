# Spec : cartes des viewers et répartition par pays

## Problem Statement

Le bot connaît la localisation de plusieurs milliers de viewers, reprise de l'ancien bot ou déclarée avec `!from`, mais le propriétaire n'a aucun moyen simple de la montrer à la communauté. L'outil SQL du MCP permet de compter par pays ou par ville, et un client MCP peut dessiner une carte à partir de ces lignes, mais c'est un travail à refaire à chaque fois, hors du bot, et Discord n'affiche pas les SVG. Le propriétaire ne veut ni service web ni carte interactive (trop lourde, et soumise à licence).

## Solution

Le bot produit lui-même deux sortes d'images à partir des localisations : la **carte des viewers**, du monde et de trois régions (Europe, Amérique du Nord, Amérique du Sud), où chaque cercle regroupe les viewers d'une zone et a une surface proportionnelle à leur nombre, et la **répartition par pays**, un classement en barres des 20 premiers pays. Le bot n'en fait que le dessin (SVG) et le résumé, par un outil MCP d'aperçu ; une commande de la machine du propriétaire les lui demande et les convertit en PNG, à déposer à la main sur Discord. Il choisit à chaque fois quelles vues inclure. Le fond de carte vient de Natural Earth (domaine public), embarqué dans le dépôt ; tout se fait sans service extérieur.

## User Stories

1. En tant que propriétaire, je veux demander une carte des viewers du monde par le MCP, afin de voir où se trouve la communauté sans écrire de requête.
2. En tant que propriétaire, je veux que le bot ne poste rien sur Discord, afin de vérifier les images avant de les montrer.
3. En tant que propriétaire, je veux obtenir les PNG par une seule commande sur ma machine, afin de ne pas charger le serveur, qui porte aussi le DNS de mon réseau.
4. En tant que propriétaire, je veux que la prévisualisation me renvoie aussi, pour chaque vue, le résumé de ce qui est dessiné (zones et nombres de viewers, noms de villes affichés, classement des pays), afin de lire les chiffres sans déchiffrer l'image.
5. En tant que propriétaire, je veux que la prévisualisation me renvoie aussi, à ma demande, le SVG de chaque image, afin de le récupérer en vectoriel si j'en ai besoin sans alourdir les autres réponses.
6. En tant que propriétaire, je veux choisir les vues à produire parmi `world`, `europe`, `north_america`, `south_america` et `countries`, afin de ne produire que ce qui m'intéresse.
7. En tant que propriétaire, je veux que toutes les vues soient produites quand je n'en précise aucune, afin d'avoir tout d'un coup pour commencer.
8. En tant que propriétaire, je veux qu'un nom de vue inconnu ou une liste vide soit refusé avec un message clair, afin de corriger ma demande.
9. En tant que propriétaire, je veux déposer moi-même les PNG sur Discord, afin de choisir ce qui est publié.
15. En tant que viewer du Discord, je veux voir les images directement dans le message, sans télécharger de fichier, afin de les regarder d'un coup d'œil.
16. En tant que viewer du Discord, je veux des images nettes quand je les agrandis, afin de distinguer les petits cercles.
17. En tant que viewer, je veux que la taille d'un cercle dise combien de viewers il regroupe, afin de comparer les zones entre elles.
18. En tant que viewer, je veux une légende des tailles de cercle sur chaque carte, afin de savoir ce que représente un cercle.
19. En tant que viewer, je ne veux pas de nombres posés sur les cercles, afin de ne pas me demander à quoi ils correspondent.
20. En tant que viewer, je veux que la carte du monde regroupe les viewers par zones d'environ 200 km, afin qu'elle reste lisible à l'échelle du globe.
21. En tant que viewer, je veux que les cartes régionales regroupent les viewers par zones d'environ 50 km, afin de distinguer les grandes villes d'une même région.
22. En tant que viewer, je veux voir sur les cartes régionales le nom des principales villes, afin de m'y repérer.
23. En tant que viewer, je veux que les noms de villes ne se chevauchent pas, afin de pouvoir les lire.
24. En tant que viewer, je veux une carte de l'Europe qui va de l'Islande à l'Oural et de l'Afrique du Nord au cap Nord, afin d'y trouver la partie la plus dense de la communauté.
25. En tant que viewer, je veux une carte de l'Amérique du Nord qui va de l'Alaska à Panama, Caraïbes comprises, afin d'y voir les États-Unis, le Canada et le Mexique.
26. En tant que viewer, je veux une carte de l'Amérique du Sud de la Colombie à la Terre de Feu, afin d'y voir le Brésil et l'Argentine.
27. En tant que viewer, je veux que les cartes ne déforment pas les surfaces, afin que la densité vue sur la carte soit juste.
28. En tant que viewer, je veux une répartition par pays qui classe les 20 premiers pays par nombre de viewers, avec ce nombre au bout de chaque barre, afin de voir d'où vient la communauté.
29. En tant que viewer, je veux une barre qui regroupe les autres pays avec leur nombre, afin de savoir ce que pèse le reste du monde.
30. En tant que propriétaire, je ne veux pas que les localisations dont le pays est inconnu apparaissent dans la répartition par pays, ni en note sur les cartes, afin de ne pas encombrer les images.
31. En tant que propriétaire, je veux que les bots ignorés ne comptent sur aucune image, afin que seuls les viewers comptent.
32. En tant que viewer, je veux que chaque image porte un titre et une phrase qui dit ce qu'elle montre (nombre de viewers placés, nombre de pays), afin de la comprendre hors contexte.
33. En tant que propriétaire, je veux que le crédit Natural Earth figure sur les cartes, afin de citer la source du fond de carte.
34. En tant que viewer, je veux des images en anglais, comme les messages du bot, afin que toute la communauté les comprenne.
35. En tant que viewer du Discord, je veux des images sur fond sombre, afin qu'elles s'accordent au thème habituel de Discord.
36. En tant que propriétaire, je veux qu'une vue sans aucun viewer (par exemple une région vide) produise quand même une image, afin que la demande n'échoue pas.
37. En tant que propriétaire, je veux que la production ne dépende d'aucun service extérieur.

## Implementation Decisions

- **Un outil MCP** : `get_localisation_views` (nom distinct de l'ancien outil d'aperçu, qui faisait les PNG : un bot pas encore mis à jour refuse l'appel au lieu de dessiner), avec `views` (liste parmi `world`, `europe`, `north_america`, `south_america`, `countries`, rendues dans cet ordre ; toutes par défaut) et `svg` (booléen, faux par défaut : le SVG de chaque vue n'est renvoyé que s'il est vrai, les résumés toujours). Il ne fait aucun PNG et ne publie rien. Pas de migration.
- **Commande `render-images`**, pour la machine du propriétaire : avec `--bot`, elle demande les SVG au bot en un seul appel MCP ; sans, elle les dessine à partir d'une copie de la base. Elle fait les PNG et les écrit dans un dossier.
- **Données comptées** : toutes les localisations, sauf celles des viewers dont le login est dans la liste des bots ignorés, exclus par la même condition SQL que le classement mensuel et les totaux de soutiens (`src/features/ignoredBots.ts`). Une carte ne compte que les localisations qui ont des coordonnées ; la répartition par pays, que celles qui ont un pays (code ISO et nom). Les pays sont comptés par leur code ISO sur toutes les images, pour que le nombre de pays du sous-titre d'une carte et celui de la répartition s'accordent ; la répartition affiche le nom le plus fréquent du pays. Avec une période, seuls comptent les viewers qui y ont une présence : `docs/specs/spec-filtre-cartes.md`.
- **Module de rendu profond** : une fonction pure qui, à partir des localisations comptées, du fond de carte et d'une vue, donne le résumé de la vue et son SVG ; la conversion SVG → PNG est une étape à part, jamais faite par le bot : elle coûte environ 70 fois le dessin et bloquerait son processus. Le résumé est la donnée que renvoie la prévisualisation et que vérifient les tests.
- **Regroupement** : cellules de 2° de côté en latitude et en longitude pour le monde, de 0,5° pour les régions. Le cercle d'une cellule est placé au barycentre de ses localisations et sa surface est proportionnelle à son nombre de viewers. Échelle propre à chaque image : le plus gros cercle de l'image a le rayon maximal. Les cercles sont dessinés du plus gros au plus petit, avec un liseré de la couleur du fond pour séparer ceux qui se chevauchent.
- **Légende des tailles** : dans un coin vide de chaque carte, trois cercles de référence dont les valeurs sont des nombres ronds (1, 2 ou 5 × 10ⁿ) au plus égaux au maximum de l'image, avec le titre « Viewers ».
- **Noms de villes** (régions seulement) : pour les 8 cellules les plus peuplées, le nom de la ville qui compte le plus de viewers dans la cellule ; un nom qui chevaucherait un nom déjà placé est omis. Aucun nom ni nombre sur la carte du monde.
- **Projections**, toutes à surfaces égales : Equal Earth pour le monde (latitudes de −58° à 84°, Antarctique exclu) ; azimutale équivalente de Lambert centrée sur chaque région. Emprises : Europe lon −25…45, lat 34…71 ; Amérique du Nord lon −170…−52, lat 7…72 ; Amérique du Sud lon −82…−34, lat −56…13.
- **Vues régionales** : décrites par une seule table (titre et emprise de chaque région), d'où sont tirées les trois vues.
- **Répartition par pays** : barres horizontales des 20 premiers pays par nombre de viewers (égalités départagées par le nom du pays), valeur écrite au bout de chaque barre, puis une barre grise « N other countries » quand il en reste. Sous-titre : nombre de viewers et nombre de pays.
- **Rendu** : textes en anglais, fond sombre, une seule teinte bleue pour les données, texte dans les encres de texte (jamais dans la couleur des données). Fond `#191919`, terres `#2e2e2e` avec frontières couleur fond, cercles `#338ced` (même style sur la carte et dans la légende des tailles), textes `#efefef` et `#9c9c9c`. Largeur logique de 1600 px pour les cartes, PNG rendu à l'échelle 2 (3200 px de large).
- **Fond de carte** : contours des pays de Natural Earth au 1:110m, dépouillés de leurs attributs et aux coordonnées arrondies, versionnés dans le dépôt avec leur source et leur licence (domaine public). Le bot le lit à l'étape de démarrage de la feature, sans accès réseau, de sorte qu'un fichier manquant ou illisible se voit au démarrage et non au premier appel.
- **Conversion en PNG** par `@resvg/resvg-js` (binaire précompilé), dans la commande seulement, avec une police embarquée ou système connue, pour que le rendu ne dépende pas des polices de la machine.
- **Glossaire** : « Carte des viewers » et « Répartition par pays » sont définis dans `GLOSSARY.md` ; le code et les descriptions d'outils emploient ces notions.

## Testing Decisions

- Un bon test passe par l'interface publique et vérifie un comportement observable : ce que renvoie l'outil, ce que la commande écrit. Il ne vérifie ni la géométrie exacte du SVG ni les pixels du PNG.
- **Seam principal : l'outil d'aperçu, appelé par `core.callTool` sur le cœur de test** (harnais existant, faux Discord, base en mémoire). Les localisations sont posées comme dans les tests de localisation existants (villes de la fixture, outil de pose de localisation), les bots ignorés par l'outil de la liste.
  - Prévisualisation : regroupement par cellule de 2° (monde) et 0,5° (régions) vu dans le résumé ; une localisation hors de l'emprise d'une région n'y figure pas ; bots ignorés exclus ; localisations sans coordonnées absentes des cartes, sans pays absentes de la répartition ; top 20 et barre « others » ; noms de villes limités à 8 ; pays comptés par code ISO, de façon identique sur les cartes et la répartition ; SVG renvoyé seulement avec `svg: true` ; vue par défaut = toutes, vue inconnue et liste vide refusées ; région vide produite ; aucune image dans le résultat.
- **Seam secondaire : la commande**, sur une base de test et face au serveur MCP d'un cœur de test : PNG valides à la largeur attendue, un seul appel au bot, refus et jeton manquant ou refusé sans fichier écrit.
- Art antérieur : `test/monthly-ranking.test.ts` et `test/localisations.test.ts` pour les outils via le cœur de test.
- **Vérifié à la main** : l'aspect des images (projection, légende des tailles, placement des noms, lisibilité de l'Europe), par la commande avec `--bot`, à travers le tunnel.

## Out of Scope

- Publication par le bot ou depuis la commande, automatique ou non : notée dans `docs/improvements/cartes.md`.
- Carte interactive, service web, accès extérieur.
- Toute amélioration du géocodage des localisations non trouvées.
- Historique des publications en base.
- Autres régions que l'Europe et les deux Amériques.
