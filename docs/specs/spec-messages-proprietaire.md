# Spec : messages au propriétaire et sons d'alerte de la console

**Status:** implemented

## Problem Statement

Pendant un stream, le propriétaire garde la console ouverte à côté d'autres fenêtres. Elle ne lui montre que ce qu'on dit au bot : quand un viewer s'adresse à lui, il ne le voit qu'en relisant le chat. Et rien ne l'avertit qu'une interpellation l'attend, alors qu'il n'a que 2 minutes pour y répondre, ni qu'une fiche de raideur est prête, ni que la console a perdu le bot.

## Solution

- Une section « Pour toi » de la console montre les messages au propriétaire, relevés par le bot pendant un stream ou non. Elle est en lecture seule : il répond dans le chat avec son propre compte.
- La console joue un son différent selon l'événement : interpellation en attente, message au propriétaire, fiche de raideur prête, bot injoignable.
- Un panneau « Réglages » contient le pseudo et les surnoms du propriétaire, et les réglages du son.

## User Stories

### Messages au propriétaire

1. En tant que propriétaire, je veux voir dans la console les messages qui me mentionnent par `@pseudo`, pour ne pas les manquer.
2. En tant que propriétaire, je veux voir aussi ceux qui citent mon pseudo sans @ ou un de mes surnoms, pour ne pas dépendre de la façon dont on m'appelle.
3. En tant que propriétaire, je veux qu'un surnom écrit avec un `@` ne compte que comme mention, pour écarter un mot trop courant ou une émoticône.
4. En tant que propriétaire, je veux que les réponses Twitch à mes messages soient relevées, pour suivre une conversation.
5. En tant que propriétaire, je veux que mes noms soient reconnus en mots entiers, sans tenir compte de la casse ni des accents.
6. En tant que propriétaire, je ne veux voir ni mes propres messages, ni ceux des bots ignorés, ni les commandes `!`.
7. En tant que propriétaire, je veux voir aussi les messages reçus hors stream, car on me parle avant et après.
8. En tant que propriétaire, je veux retrouver les messages reçus quand la console était fermée.
9. En tant que propriétaire, je veux qu'un message adressé au bot et à moi apparaisse des deux côtés, et que le bot y réponde comme d'habitude.
10. En tant que viewer, je ne veux pas que le bot réponde à un message qui n'est adressé qu'au propriétaire.
11. En tant que viewer, je veux que mes messages au propriétaire ne soient pas conservés en base ni transmis à Claude.
12. En tant que propriétaire, je veux voir qui parle, l'heure et le texte, du plus récent au plus ancien.
13. En tant que propriétaire, je veux distinguer les messages que je n'ai pas vus, et les marquer tous comme vus d'un clic.
14. En tant que propriétaire, je veux que cet état survive au rechargement de la page.
15. En tant que propriétaire, je veux lire dans le titre de la page le nombre d'interpellations en attente et de messages non vus.
16. En tant que propriétaire, je veux régler mon pseudo et mes surnoms dans la console, sans redémarrer le bot.
17. En tant que propriétaire, je veux que la section m'invite à donner mon pseudo tant qu'il manque.

### Sons

18. En tant que propriétaire, je veux un son quand une interpellation m'attend, pour répondre avant l'échéance.
19. En tant que propriétaire, je veux un son quand un message m'est adressé.
20. En tant que propriétaire, je veux un son quand une nouvelle fiche de raideur est prête, même si Claude n'a rien proposé ou si le profil est illisible.
21. En tant que propriétaire, je veux un son quand le bot ou la console ne répond plus depuis 15 secondes, pour ne pas prendre une panne pour du calme.
22. En tant que propriétaire, je veux reconnaître l'événement à son seul son.
23. En tant que propriétaire, je ne veux pas de son pour ce qui était déjà là à l'ouverture de la page.
24. En tant que propriétaire, je veux un seul son, le plus urgent, quand plusieurs événements arrivent ensemble.
25. En tant que propriétaire, je ne veux pas de rappel, ni de son quand le bot répond seul.
26. En tant que propriétaire, je veux activer ou couper tous les sons, régler leur volume, couper chaque type et l'écouter.
27. En tant que propriétaire, je veux que ces réglages soient retenus par mon navigateur.
28. En tant que propriétaire, je veux voir que le navigateur bloque le son, et le débloquer d'un clic.

## Implementation Decisions

### Le bot

- **Une nouvelle fonctionnalité du cœur**, indépendante des interpellations : elle écoute les messages du chat, n'envoie rien et ne change ni les salutations, ni les présences, ni les réponses. Les bots ignorés sont déjà écartés par le cœur.
- **Reconnaissance** : login du propriétaire, avec ou sans `@`, ou un surnom, en mots entiers, casse et accents ignorés. La recherche de noms entiers des interpellations est partagée, pas recopiée. Contrairement à elles, un nom seul, sans autre mot, compte. Le propriétaire est reconnu comme auteur par son login.
- **Réponses Twitch** : Twitch place `@pseudo` en tête du texte, la reconnaissance suffit. Aucun tag supplémentaire n'est lu. À vérifier sur un vrai message.
- **Mémoire seulement** : les 50 derniers, 24 heures au plus, par instance du cœur ; un redémarrage les perd. Rien en base ni dans les journaux.
- **Identifiant** de message croissant et jamais réutilisé, même après un redémarrage, car la page retient ce qui est vu.
- **Réglages** : pseudo et surnoms dans les réglages existants, en base, sans migration. Un outil MCP les remplace ensemble ; il refuse un surnom vide une fois normalisé et retire le `@` et les majuscules du pseudo. Pseudo vide : rien n'est relevé, même avec des surnoms. Un changement ne vaut que pour les messages suivants.
- **Synchronisation** : l'outil existant de la console renvoie en plus le pseudo, les surnoms et les messages. Aucun autre outil ne donne ces messages.

### La console

- **Service** : une action de plus, qui relaie l'enregistrement du pseudo et des surnoms, avec les mêmes contrôles d'origine que les autres. Les messages au propriétaire n'entrent pas dans les demandes à Claude.
- **Section « Pour toi »**, au-dessus de l'historique, toujours visible, sans champ de réponse. Tout texte est affiché comme du texte. Face à un bot qui ne connaît pas ces messages, la section et ses réglages sont masqués et le reste marche.
- **Vu / non vu** : la page retient dans le navigateur le dernier identifiant vu ; « Tout est vu » le porte au plus récent affiché. Les messages reçus console fermée sont non vus.
- **Titre** : somme des interpellations en attente et des messages non vus. Les fiches de raideur n'y entrent pas.

### Les sons

- **Décision séparée du son** : un module de la page, sans accès au DOM ni à l'audio, reçoit chaque événement du service et l'heure, et rend le type de son à jouer ou rien. La page lui signale aussi la perte du service et le passage du temps.
- **Référence** : le premier état connecté reçu après l'ouverture. Ce qu'il contient ne sonne jamais. Après une coupure, ce qui est arrivé entre-temps est nouveau et sonne.
- **Priorité**, un son au plus par synchronisation : interpellation en attente, message au propriétaire, fiche de raideur, bot injoignable. Les types coupés sont écartés avant ce choix. Ce qui n'a pas sonné ne sonne pas plus tard.
- **Fiche de raideur** : une fois par fiche, à la fin des propositions, réussies ou non, ou quand le profil est introuvable ou illisible. Ni « Autres propositions », ni un nouveau raid du même raideur tant que la fiche est affichée.
- **Bot injoignable** : après 15 secondes continues sans état, que la panne vienne du bot, du tunnel ou du service de la console ; une fois par coupure, sans son au retour. Pas de son si la page n'a jamais été connectée.
- **Sons synthétisés** par la page (Web Audio), courts et distincts, celui de la panne plus grave ; aucun fichier audio, politique de sécurité de la page inchangée.
- **Réglages** retenus par le navigateur : général (coupé tant qu'il n'a jamais été activé), volume commun, une case et un bouton d'écoute par type. Activer joue un exemple.
- **Blocage par le navigateur** : si le son est activé mais bloqué, le bouton de l'en-tête le dit, et le premier clic dans la page le débloque.
- Deux pages ouvertes sonnent chacune.

## Testing Decisions

- Un bon test passe par une entrée publique et ne vérifie que ce qui en sort.
- **Le cœur** (existant ; prior art : tests des interpellations) : noms avec et sans `@`, surnoms, mots entiers, accents, nom seul ; exclusions ; hors stream ; message adressé aux deux ; silence du bot ; limites de 50 et de 24 heures ; redémarrage sans identifiant réutilisé ; pseudo vide ; rien en base.
- **L'entrée HTTP de la console** (existant ; prior art : tests de la console et de ses propositions) : enregistrement relayé, refus d'une origine étrangère, refus du bot rendu à la page, messages transmis à la page et absents des demandes à Claude.
- **Le module de décision des sons** (nouveau point de test, seul ajouté) : une suite d'événements et d'heures en entrée, les sons en sortie. Priorités : silence à l'ouverture, une fois par élément, ordre d'urgence, types coupés, fiche en échec ou au profil illisible, 15 secondes de coupure, accroc plus court, reprise.
- Vérifiés à la main : affichage, sons, réglages retenus, blocage par le navigateur, vraie réponse Twitch.

## Out of Scope

- Répondre depuis la console, ou suivre les réponses du propriétaire dans le chat.
- Notifications du navigateur.
- Son quand le bot répond seul, et rappels.
- Mémoire générale du chat (`docs/improvements/commandes.md`).
- Relecture des messages au propriétaire par le MCP.

## Further Notes

- Le bot est à déployer sur le NAS, à un moment calme, hors stream ; la console peut l'être avant, les sons d'interpellation, de raideur et de panne marchant avec l'ancien bot.
- Compléter la section « Console » du `README.md` à la fin de l'implémentation, et retirer le thème `docs/improvements/console.md` avec sa ligne d'index.
