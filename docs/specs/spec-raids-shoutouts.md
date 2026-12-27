# Spec : raids et shoutouts

**Status:** implemented

## Problem Statement

Quand un streamer sans ligne personnelle raide la chaîne, le bot poste toujours la même ligne, « #follow #twitch #icon », sans même le nommer. Un streamer qui a des lignes personnelles peut, lui, recevoir un shoutout sans lien vers sa chaîne, parce que ses lignes de salutation n'en contiennent pas toutes. Et comme le raideur écrit presque toujours dans le chat juste après son raid, il risque de lire deux fois la même phrase en deux minutes : dans le shoutout, puis dans sa salutation.

Pour mieux présenter un inconnu, le propriétaire va aujourd'hui lire sa bio sur Twitch, invente une phrase et l'ajoute à la main. Pendant un stream à plusieurs raids, il n'en a pas le temps.

## Solution

**Lot 1, le bot.** Un shoutout, sur `!so` ou sur raid, donne toujours le lien de la chaîne : le bot tire une ligne personnelle du streamer qui le contient, sinon une des lignes de shoutout, une liste commune que le propriétaire modifie par le MCP. La salutation qui suit utilise une autre phrase.

**Lot 2, la console.** Chaque raideur sans ligne personnelle donnant le lien de sa chaîne a une fiche de raideur : son raid, sa bio, sa dernière catégorie, son titre et trois lignes proposées par Claude. Le propriétaire en choisit, en corrige ou en écrit ; elles sont enregistrées pour les prochaines fois. Rien ne part dans le chat à ce moment-là.

Le lot 1 se livre et se déploie sans attendre le lot 2.

## User Stories

### Shoutouts (lot 1)

1. En tant que mod, je veux que `!so` donne toujours le lien de la chaîne recommandée, pour que les viewers puissent la suivre.
2. En tant que streamer qui raide la chaîne, je veux un shoutout qui donne le lien de ma chaîne, pour que les viewers la découvrent.
3. En tant que viewer, je veux un seul message du bot par raid, sans annonce du raid ni nombre de viewers, parce que d'autres bots l'annoncent déjà.
4. En tant que propriétaire, je veux que le shoutout prenne une ligne personnelle du streamer qui contient `#twitch`, quand il en a une, pour garder la présentation écrite pour lui.
5. En tant que propriétaire, je veux que les lignes personnelles sans `#twitch` ne servent qu'aux salutations, pour qu'une phrase d'accueil ne serve pas de recommandation.
6. En tant que propriétaire, je veux qu'un streamer sans ligne personnelle avec `#twitch` reçoive une ligne de shoutout tirée au hasard, pour que les raids d'une soirée ne se ressemblent pas.
7. En tant que viewer, je ne veux pas voir deux fois de suite la même ligne de shoutout.
8. En tant que propriétaire, je veux lister, ajouter et supprimer les lignes de shoutout par le MCP, pour les faire évoluer sans redéployer le bot.
9. En tant que propriétaire, je veux qu'une ligne de shoutout sans `#twitch` soit refusée, pour que le lien ne manque jamais.
10. En tant que propriétaire, je veux que la dernière ligne de shoutout ne puisse pas être supprimée, pour que le bot ait toujours quelque chose à dire.
11. En tant que propriétaire, je veux trouver sept lignes de shoutout dès l'installation, pour ne rien avoir à saisir.
12. En tant que propriétaire, je veux que les interrupteurs de `!so` et du raid gardent leur effet, et qu'un raid soit enregistré même quand son shoutout est coupé.

### Salutation du raideur (lot 1)

13. En tant que raideur, je veux être salué après mon premier message, sans tirage au sort (`spec-salutations-retardees.md`), même si je viens de recevoir un shoutout.
14. En tant que raideur, je ne veux pas que cette salutation répète la phrase du shoutout.
15. En tant que raideur dont la seule ligne personnelle vient de servir au shoutout, je veux être salué comme un viewer sans ligne personnelle, avec une ligne de scénario ou de langue.
16. En tant que streamer recommandé par `!so`, je veux la même règle, pour ne pas lire deux fois la même phrase.

### Fiche de raideur (lot 2)

17. En tant que propriétaire, je veux une fiche pour chaque raideur sans ligne personnelle avec `#twitch`, pour savoir qui il me reste à présenter.
18. En tant que propriétaire, je veux une seule fiche par raideur, celle de son dernier raid, même s'il a raidé plusieurs fois.
19. En tant que propriétaire, je veux que les raids déjà enregistrés donnent aussi des fiches, pour rattraper ceux du 23 décembre.
20. En tant que propriétaire, je ne veux pas de fiche pour un `!so`, pour que la liste reste courte.
21. En tant que propriétaire, je veux voir le nom, le lien de la chaîne, la date du raid, le nombre de viewers, la bio, la dernière catégorie et le titre, pour présenter le streamer sans quitter la console.
22. En tant que propriétaire, je veux que la fiche reste utilisable si Twitch ne répond pas ou si la chaîne n'existe plus, pour écrire ma ligne ou l'ignorer.
23. En tant que propriétaire, je veux que les fiches restent après la fin du stream, pour les traiter au calme.
24. En tant que propriétaire, je veux ignorer une fiche, pour écarter un raideur que je ne veux pas présenter.
25. En tant que propriétaire, je veux qu'une fiche ignorée revienne au prochain raid du même streamer.
26. En tant que propriétaire, je veux les fiches dans une section à part, sous les interpellations en attente, pour ne pas être gêné pendant le stream.

### Propositions de lignes (lot 2)

27. En tant que propriétaire, je veux trois lignes proposées par Claude sans avoir à cliquer, pour n'avoir qu'à choisir.
28. En tant que propriétaire, je veux que les propositions des interpellations passent toujours avant celles des fiches, parce qu'un viewer attend.
29. En tant que propriétaire, je veux redemander des propositions, pour le cas où aucune ne me plaît ou la demande a échoué.
30. En tant que propriétaire, je veux corriger une proposition ou écrire ma propre ligne.
31. En tant que propriétaire, je veux enregistrer plusieurs lignes d'un coup, pour que les prochains shoutouts varient.
32. En tant que propriétaire, je veux qu'une ligne sans `#twitch` soit refusée avec son explication, sinon la fiche resterait là.
33. En tant que propriétaire, je veux que rien ne soit envoyé dans le chat quand j'enregistre, pour ne pas présenter deux fois le raideur.
34. En tant que raideur qui parle pour la première fois après l'enregistrement, je peux être salué avec la nouvelle ligne.
35. En tant que streamer, je ne veux pas que Claude invente quelque chose sur moi quand ma bio est vide ou vague.
36. En tant que propriétaire, je veux que la bio soit traitée comme une donnée, pour qu'un inconnu ne puisse pas donner de consignes à Claude.
37. En tant que streamer, je ne veux pas que ma bio soit conservée par le bot.

## Implementation Decisions

### Lot 1 : le bot

- **Choix de la ligne**, le même pour `!so` et pour un raid : au hasard parmi les lignes personnelles qui contiennent `#twitch` (sans tenir compte de la casse, comme le remplacement des variables), sinon parmi les lignes de shoutout. La constante « #follow #twitch #icon » disparaît.
- **Tirage** : par la source de hasard du contexte. La dernière ligne de shoutout envoyée est écartée tant qu'il en existe une autre ; elle est oubliée au redémarrage, comme la dernière salutation.
- **Schéma** : une table des lignes de shoutout (texte, date d'ajout), remplie par la migration avec :
  - `Go say hi to #name, and #follow: #twitch #icon`
  - `#name is a friend of the club, #follow! #twitch #icon`
  - `Good people, good vibes: #name! #follow #twitch #icon`
  - `Do yourself a favor and visit #name: #twitch #icon`
  - `Have you met #name? #follow: #twitch #icon`
  - `One more tab won't hurt: #name is right here #twitch #icon`
  - `My circuits recommend #name! #follow #twitch #icon`
- **MCP** : `list_shoutout_lines`, `add_shoutout_line` et `delete_shoutout_line`, sur le modèle des outils des lignes de salutation. L'ajout refuse un texte vide ou sans `#twitch` ; la suppression refuse la dernière ligne.
- **Salutation après un shoutout** : le shoutout ne lance pas le délai de 8 heures. Le bot retient, par streamer et en mémoire, la ligne personnelle de son dernier shoutout, pendant 8 heures au plus ; la salutation l'écarte. S'il ne reste aucune ligne personnelle, le choix est celui d'un viewer sans ligne personnelle. La règle existante qui écarte la dernière salutation envoyée ne change pas, ni les parts (80 % de lignes personnelles quand le pays est connu).

### Lot 2 : le bot

- **Port Twitch**, nouveau port du cœur : donne, pour un identifiant Twitch, la bio, la dernière catégorie, le titre et les tags, ou l'indication que la chaîne n'existe plus. Son adaptateur interroge Helix (`Get Users`, `Get Channel Information`) et partage le jeton d'application, avec son renouvellement, avec la détection du live.
- **Fiches** : déduites des raids enregistrés, sans table des fiches. Un raideur, reconnu par son identifiant Twitch, a une fiche si le login de son dernier raid n'a pas de ligne personnelle avec `#twitch` et si ce raid n'est pas ignoré. L'interrupteur du raid n'y change rien, ni le fait que le raid ait eu lieu hors stream.
- **Schéma** : chaque raid gagne une date d'ignorance, vide par défaut. Ignorer une fiche marque tous les raids connus du raideur.
- **MCP** :
  - `sync_console` donne en plus les fiches, le raid le plus récent d'abord, avec les seules données en base : elle est appelée toutes les 3 secondes et n'attend jamais Twitch ;
  - `get_raider_profile` lit le profil Twitch d'un raideur ;
  - `save_raider_lines` enregistre une ou plusieurs lignes personnelles pour un raideur, toutes ou aucune ;
  - `ignore_raider` ignore sa fiche.
- **Contrôle des lignes enregistrées** : `#twitch` obligatoire, une seule ligne de texte, 300 caractères au plus avant remplacement des variables, pas de `/`, `\`, `!` ou `.` au début. Les doublons d'une même demande ne sont gardés qu'une fois. `add_salutation_line` ne change pas et fait aussi disparaître la fiche si la ligne contient `#twitch`.
- La bio n'est écrite ni en base ni dans les journaux.

### Lot 2 : la console

- Le service lit le profil une fois par fiche et le garde en mémoire tant que la fiche existe. Un échec s'affiche sur la fiche ; le bouton qui redemande des propositions relit aussi le profil.
- Une fiche absente de `sync_console` (bot plus ancien) vaut « aucune fiche ».
- **Propositions** : le même générateur et le même modèle que pour les interpellations, une demande à la fois dans une file commune où les interpellations passent d'abord. Une demande déjà lancée n'est pas interrompue : une interpellation attend donc 20 secondes au plus.
- **Consignes propres aux fiches** : trois lignes différentes par l'idée, en anglais, une phrase courte, chaleureuse et tous publics, qui recommande la chaîne ; `#name` ou `#atname`, toujours `#twitch`, `#follow` et `#icon` permis, aucun autre lien. N'affirmer que ce que disent la bio, la catégorie, le titre et les tags ; sans bio, s'appuyer sur la catégorie et le titre ; ne pas deviner le genre du streamer. Les notes du propriétaire et la liste des chansons ne sont pas transmises.
- La bio, le titre et les tags sont transmis comme une donnée à part, jamais mêlés aux consignes, et affichés comme du texte, jamais comme du HTML.
- Une proposition sans `#twitch` ou qui ne passerait pas le contrôle du bot est écartée. Si aucune ne reste, la demande a échoué. Chaîne disparue ou profil illisible : pas de demande à Claude, la saisie manuelle reste possible.
- **Page** : une section « Raideurs à présenter » sous les interpellations en attente, absente quand il n'y a pas de fiche. Chaque proposition est modifiable et se coche ; un champ libre permet d'écrire la sienne ; « Enregistrer » enregistre les lignes cochées et le champ libre, « Ignorer » ignore la fiche. Une saisie en cours n'est pas perdue à la synchronisation suivante.

## Testing Decisions

- Un bon test passe par une entrée publique et ne vérifie que ce qui en sort : messages au chat, résultats d'outils, ce que reçoit la page.
- **Aucun nouveau point de test** : les deux points existants suffisent.
  - **Le cœur** (lots 1 et 2), avec horloge, chat et base de test, plus un faux port Twitch. Prior art : tests des shoutouts, des salutations et du schéma ; faux port YouTube.
  - **L'entrée HTTP de la console** (lot 2), avec le faux bot et le faux générateur. Prior art : tests de la console et des propositions.
- La lecture des réponses de Helix se teste en fonction pure, comme l'observation du stream.
- **Priorités du lot 1** : ligne personnelle sans `#twitch` écartée d'un shoutout mais gardée en salutation ; repli sur les lignes de shoutout ; pas de répétition ; refus des outils ; salutation différente du shoutout, avec une et plusieurs lignes personnelles ; délai de 8 heures non lancé.
- **Priorités du lot 2** : une fiche par raideur ; raids déjà en base ; disparition après enregistrement ou ignorance ; retour au raid suivant ; enregistrement tout ou rien ; rien dans le chat ; synchronisation qui n'attend pas Twitch ; bio absente de la base ; interpellations servies d'abord ; bio transmise hors des consignes ; proposition sans `#twitch` écartée ; Twitch en échec.
- Tests ciblés : shoutouts, salutations, schéma ; puis console, propositions, observation Helix.
- Vérifiés à la main : la page dans le navigateur, le vrai Helix, le vrai `claude -p`, un vrai raid.

## Out of Scope

- Remerciement propre au raid, nombre de viewers dans le chat, seuil de viewers.
- Envoi dans le chat de la ligne choisie au moment où elle est enregistrée.
- Fiche pour un streamer recommandé par `!so`.
- Lignes de shoutout ou lignes proposées dans une autre langue que l'anglais.
- Lignes de shoutout propres à un scénario.
- Modification ou suppression de lignes existantes dans la console.
- Contrôle automatique des chaînes recommandées (contenu, raid malveillant) : l'interrupteur du raid reste le moyen de couper.

## Further Notes

- Les six streamers sans ligne personnelle qui ont raidé le 23 décembre auront une fiche dès la mise en service du lot 2.
