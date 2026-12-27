# Spec : garnitures des phrases (`#cheese`, `#fruit`, `#cookie`, `#food`)

**Status:** implemented

## Problem Statement

La nourriture, le fromage surtout, est une blague de la chaîne. Mais une phrase du bot nomme toujours le même fromage : pour varier, il faut écrire une ligne par fromage. Le propriétaire ne peut pas non plus doser la part du fromage face au reste. Et quand un viewer parle de fromage au bot, il reçoit une ligne par défaut, sans rapport.

## Solution

- Une phrase peut contenir une variable, `#cheese` ou `#some_cheese`, remplacée à l'envoi par un élément tiré au hasard dans une garniture : « Comté », « a slice of Comté ».
- `#food` et `#some_food` tirent d'abord la garniture (fromage, fruit, cookie), selon des proportions que le propriétaire règle par curseurs dans la console.
- Les garnitures se gèrent en direct par le MCP ; en créer une donne aussitôt ses variables.
- Le bot refuse une phrase dont une variable n'existe pas, plutôt que de l'envoyer telle quelle au chat.
- Il reconnaît le fromage, 🧀 compris, et les cookies dans les messages qu'on lui adresse.

## User Stories

### Les phrases

1. En tant que viewer, je veux que le bot nomme un fromage différent d'une fois à l'autre, pour que la blague ne s'use pas.
2. En tant que viewer, je veux lire une phrase correcte quel que soit l'élément tiré (« a slice of Comté », « some burrata »).
3. En tant que viewer, je veux que la phrase commence par une majuscule même si une variable l'ouvre.
4. En tant que viewer, je ne veux pas voir deux fois de suite le même fromage, même dans deux phrases différentes.
5. En tant que propriétaire, je veux écrire `#cheese`, `#fruit` ou `#cookie` dans une phrase, pour la varier sans multiplier les lignes.
6. En tant que propriétaire, je veux écrire `#some_cheese`, pour offrir une portion sans me soucier de la tournure.
7. En tant que propriétaire, je veux écrire `#food` ou `#some_food`, pour que la phrase parle tantôt de fromage, tantôt de fruits, tantôt de cookies.
8. En tant que propriétaire, je veux employer deux fois la même variable dans une phrase et obtenir deux éléments différents (« Comté or Brie? »).
9. En tant que propriétaire, je veux ces variables partout où `#icon` marche : salutations, réponses, shoutouts, lignes de raideur, réponses écrites dans la console.
10. En tant que propriétaire, je veux que mes phrases actuelles donnent exactement le même résultat qu'avant.

### Les garnitures

11. En tant que propriétaire, je veux trouver au déploiement des fromages, des fruits et des cookies prêts à servir.
12. En tant que propriétaire, je veux lister les garnitures, leurs éléments et leurs poids par le MCP.
13. En tant que propriétaire, je veux créer une garniture par le MCP, même pendant un stream, et employer aussitôt ses variables.
14. En tant que propriétaire, je veux ajouter ou retirer un élément sans réécrire toute la liste.
15. En tant que propriétaire, je veux ajouter un élément sans portion, et obtenir « some » suivi de son nom.
16. En tant que propriétaire, je veux créer une garniture sans rapport avec la nourriture, sans qu'elle entre dans `#food`.
17. En tant que propriétaire, je veux qu'on m'empêche de supprimer une garniture encore employée, en me disant par quelles lignes.
18. En tant que propriétaire, je veux qu'on refuse une phrase dont une variable est mal écrite, en me donnant les variables valides.

### Les proportions

19. En tant que propriétaire, je veux régler dans la console la part de chaque garniture dans `#food`, et voir le pourcentage obtenu.
20. En tant que propriétaire, je veux mettre une garniture à 0, pour la retirer de `#food` sans la supprimer.
21. En tant que propriétaire, je veux que le réglage serve dès la phrase suivante et survive à un redémarrage.
22. En tant que propriétaire, je veux pouvoir le régler aussi par le MCP, console fermée.
23. En tant que propriétaire, je veux que la console marche encore avec un bot qui ne connaît pas les garnitures.

### Les réponses

24. En tant que viewer qui parle de fromage au bot, avec le mot, le nom d'un fromage ou 🧀, je veux une réponse sur le fromage.
25. En tant que viewer qui parle de cookies au bot, je veux une réponse sur les cookies.
26. En tant que viewer qui écrit un surnom du bot suivi d'un simple smiley, je ne veux toujours pas de réponse : je ne lui parle pas.

## Implementation Decisions

### Garnitures et tirage

- **Une nouvelle fonctionnalité du cœur** possède les garnitures : leurs tables, leur contenu livré, leurs outils, le tirage et le contrôle des variables. En code, une garniture est un `filling`, un élément un `item`.
- **Rendu** : le rendu commun des phrases, déjà partagé par les salutations, les réponses et les shoutouts, demande ses éléments à cette fonctionnalité. Aucun de ces appelants ne traite les garnitures lui-même.
- **Variables** : casse ignorée, mot entier. `#cheese` donne le nom seul, `#some_cheese` la portion, ou « some » et le nom si elle manque.
- **`#food`** : seule variable générique, fixée dans le code. Elle tire une garniture selon les poids, puis un élément.
- **Tirage** : un par occurrence, avec la source de hasard du cœur, sollicitée seulement si la phrase contient une telle variable.
- **Non-répétition** : le dernier élément tiré d'une garniture est écarté du tirage suivant, quelles que soient la forme, la phrase et la voie (`#cheese` ou `#food`), sauf s'il est seul. Retenu en mémoire ; un redémarrage l'oublie. `#food` peut tirer deux fois de suite la même garniture.
- **Majuscule** : première lettre de l'élément, quand la variable est au début de la phrase envoyée ou suit `.`, `!` ou `?` et une espace. Ailleurs, y compris après la mention ajoutée devant une réponse de la console, l'élément garde sa forme enregistrée. Les autres variables ne changent pas.
- **Texte inséré** : jamais relu comme une variable.

### Contrôles

- **Variable inconnue** : `#` suivi d'une lettre, puis de lettres, chiffres ou `_`, qui n'est ni une variable existante ni celle d'une garniture. Refusée dans toute ligne enregistrée (salutation, réponse, shoutout, raideur) et dans une réponse de la console, avec la liste des variables valides. `#34` reste permis, car une ligne personnelle en base en contient un, ainsi que l'ancre d'un lien, avec ou sans `https://`, laissée telle quelle à l'envoi.
- Les lignes déjà en base ne sont pas revérifiées. Une variable inconnue y part telle quelle, comme aujourd'hui.
- **Nom de garniture** : lettres minuscules sans accent, au singulier par convention. Refusé si c'est `food` ou `some`, ou s'il commence par `name`, `atname`, `icon`, `follow` ou `twitch` : `#names` serait lu comme `#name` suivi d'un s.
- **Élément** : nom et portion sur une seule ligne, 60 caractères au plus, sans `#` ni lien, et sans caractère de tête interdit aux lignes du chat. Pas de doublon dans une garniture, casse ignorée.
- **Garniture vide** impossible : le dernier élément ne se supprime pas.
- **Suppression d'une garniture** : refusée si une ligne, de n'importe quel type et même d'un scénario inactif, emploie une de ses variables, ou si elle est la seule dont le poids n'est pas nul.
- **Poids** : entier de 0 à 10, 0 pour une garniture nouvelle ; refus si tous sont à 0.

### Schéma et outils

- Deux tables : les garnitures (nom, poids) et leurs éléments (nom, portion facultative). Contenu livré par la migration, modifiable ensuite.
- **Outils MCP** : lister les garnitures ; créer une garniture ou remplacer sa liste ; ajouter un élément ; supprimer un élément ; supprimer une garniture ; régler un ou plusieurs poids, tous ou aucun.
- Les descriptions des outils qui enregistrent une ligne mentionnent ces variables et l'outil qui les liste.

### Contenu livré

| Garniture | Poids | Éléments (portion ; nom seul s'il en diffère) |
|---|---|---|
| `cheese` | 5 | a slice of Comté · a piece of Camembert · a ball of mozzarella · a wedge of Brie · a piece of Roquefort · a piece of Reblochon · some raclette · a slice of Emmental · a slice of Gouda · some Parmesan · a piece of Gorgonzola · some burrata · some feta · a slice of Manchego · a slice of Cheddar · some Halloumi · a slice of queijo minas · a stick of queijo coalho · a spoonful of requeijão |
| `fruit` | 3 | a tangerine · a clementine · a mandarin · an orange · a blood orange · a grapefruit · a lemon · a lime · a yuzu · a kumquat · a pomelo ; nom seul au pluriel (tangerines, clementines… ; « yuzu » invariable) |
| `cookie` | 2 | a chocolate chip cookie · an oatmeal cookie · a peanut butter cookie · a gingerbread cookie · a brigadeiro cookie · a tangerine cookie · a macaron · a snickerdoodle · an alfajor ; nom seul au pluriel (chocolate chip cookies… alfajores) ; et a piece of shortbread · a speculoos · a handful of amaretti (shortbread, speculoos, amaretti) |

### Thèmes de réponse

- **Émojis** : un émoji peut être le mot-clé d'un thème. Il est reconnu même collé à un mot ou à un autre émoji, avec ou sans sélecteur de variante. Cela ne vaut que pour le choix du thème : la détection des noms et des interpellations ne change pas (récit 26).
- Les thèmes « fromage » et « cookie » sont créés dans « base » par le MCP, après le déploiement et l'accord du propriétaire sur les textes (voir Further Notes).

### Console

- **Synchronisation** : l'outil existant renvoie en plus le nom et le poids de chaque garniture, pas ses éléments.
- **Service** : une action de plus, qui relaie les poids, avec les mêmes contrôles d'origine que les autres.
- **Page** : dans « Réglages », un bloc « Nourriture » avec un curseur de 0 à 10 par garniture et son pourcentage arrondi, recalculé pendant le geste. L'enregistrement se fait au relâchement. Une synchronisation ne déplace pas un curseur en cours de réglage. Sur un refus, le message du bot s'affiche et le curseur reprend la valeur du bot.
- Face à un bot qui ne donne pas de garnitures, le bloc est masqué et le reste marche.
- **Demandes à Claude** : les lignes du scénario données en exemple peuvent contenir ces variables ; les consignes les citent avec celles à ne pas écrire. Claude continue de nommer lui-même un aliment.

## Testing Decisions

- Un bon test passe par une entrée publique et ne vérifie que ce qui en sort : messages au chat, résultats d'outils, réponses HTTP.
- **Aucun nouveau point de test.**
- **Le cœur** (existant ; prior art : tests des scénarios, des salutations et des shoutouts), avec un faux chat, une fausse horloge et une source de hasard contrôlée. Priorités : les deux formes, portion absente ; tirage par occurrence ; non-répétition entre phrases et par `#food` ; proportions, poids à 0 ; majuscule ; chaque type de ligne ; chaque refus, `#34` accepté ; suppression refusée ; garniture créée en direct ; réglage gardé après redémarrage ; 🧀 seul, collé, et surnom suivi d'un smiley ; phrases sans garniture inchangées.
- **L'entrée HTTP de la console** (existant ; prior art : tests de la console) : poids relayés, origine étrangère refusée, refus du bot rendu à la page.
- Vérifiés à la main : les curseurs dans le navigateur, et le bloc masqué face à un ancien bot.

## Out of Scope

- Modifier les listes d'éléments dans la console.
- Doser le choix des phrases : les poids ne jouent que sur `#food`.
- Poids propres à un scénario, autres variables génériques, plus de deux niveaux.
- Variables de garniture dans les propositions de Claude.
- Accord dans d'autres langues que l'anglais.
- Remarques spontanées et contexte des réponses (`docs/improvements/remarques.md`, `docs/improvements/interpellations.md`).
- Thème de réponse « fruit » : « orange » et « tangerine » désignent trop souvent la chaîne ou une couleur.

## Further Notes

- **Ordre** : déployer le bot hors stream, puis ajouter par le MCP les textes ci-dessous. La console peut être mise à jour avant ou après.
- **Textes proposés, à valider par le propriétaire avant l'ajout** :
  - Thème « fromage » (`cheese`, `cheesy`, `fromage`, `queijo`, 🧀, `comté`, `camembert`, `mozzarella`, `brie`, `roquefort`, `reblochon`, `raclette`, `emmental`, `gouda`, `parmesan`, `gorgonzola`, `burrata`, `feta`, `manchego`, `cheddar`, `halloumi`, `requeijão`) :
    - « Did someone say cheese? I'm having #some_cheese, #name! »
    - « You had me at cheese, #name. #cheese or #cheese? #icon »
    - « My favourite, #name? #cheese. Ask me again tomorrow, it will change »
    - « Careful #name, I run on electricity and #cheese »
    - « Sharing is caring, #name: here is #some_cheese #icon »
  - Thème « cookie » (`cookie`, `cookies`, `biscuit`, `biscuits`) :
    - « I accept all cookies, #name! Especially #cookie »
    - « No banner needed #name, I always say yes to #some_cookie #icon »
    - « My browser is full of cookies, #name. My stomach would like #some_cookie too »
  - Salutations, lignes de langue anglaises :
    - « Hi #name! I saved you #some_food #icon »
    - « Welcome #name! There is #some_food waiting for you #icon »
    - « Hello #name! Today's menu: good music and #food #icon »
    - « #name! Quick, before someone eats it: #some_food, just for you #icon »
- **Égalité entre thèmes** : « ttcbot I love cheese » compte un mot-clé pour « merci » (`love`) et un pour « fromage » ; le premier créé, « merci », l'emporte. Pendant un scénario temporaire, les thèmes de celui-ci passent avant ceux de « base ». Le mot-clé `love` est déjà signalé trop large dans `docs/improvements/interpellations.md`.
