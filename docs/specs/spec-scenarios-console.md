# Spec : scénarios de réponse et console

**Status:** implemented

## Problem Statement

Le bot revient sur la chaîne après plusieurs mois d'absence. Les viewers vont lui parler, et il ne sait que saluer, recommander des streamers et traiter des commandes : il ignorerait ceux qui s'adressent à lui. Le propriétaire veut que le bot parle de son retour pendant quelques jours, puis d'autres sujets selon les moments, sans dire n'importe quoi, et que cela marche aussi pendant les streams qu'il ne supervise pas. Quand il est présent, il veut voir ce qu'on dit au bot, répondre à sa place avec l'aide de Claude, et enrichir les réponses du bot au fil du temps.

## Solution

- Le bot reconnaît les interpellations et y répond avec les lignes de réponse du scénario actif, choisies par thème d'après des mots-clés. Un scénario temporaire a une date de fin ; ensuite le scénario permanent « base » reprend.
- Il conserve les interpellations 30 jours, avec la réponse donnée, pour les relire après le stream.
- Une console, page web locale sur le poste du propriétaire, montre les interpellations en attente et l'historique. Le propriétaire y valide, modifie ou écrit les réponses, et peut les ajouter au corpus.
- Claude y propose des réponses, à partir d'un contexte écrit par le propriétaire, de la songlist et de la ligne personnelle du viewer. Rien ne part sans validation.
- Sans console, le bot fonctionne seul.

## User Stories

### Lot 1 : le bot

1. En tant que viewer, je veux que le bot me réponde quand je le mentionne ou que je le nomme pendant un stream, pour ne pas être ignoré.
2. En tant que viewer, je veux que le bot me reconnaisse aussi quand j'écris un de ses surnoms, pour ne pas avoir à connaître son login exact.
3. En tant que viewer qui demande au bot où il était, je veux une réponse sur ses vacances, pour que l'échange ait du sens.
4. En tant que viewer dont le message ne correspond à aucun thème, je veux une ligne par défaut, pour avoir tout de même une réponse.
5. En tant que viewer dont le premier message s'adresse au bot, je veux recevoir une réponse et non une réponse plus une salutation.
6. En tant que viewer sans ligne personnelle, je veux être salué par une ligne du scénario actif s'il en a (une fois sur deux si mon pays est connu), pour sentir que le bot est de retour.
7. En tant que viewer avec une ligne de salutation personnelle, je veux continuer à être salué avec elle, et non avec une ligne du scénario.
8. En tant que viewer, je ne veux pas que le bot inonde le chat : une réponse par viewer par minute, et une toutes les 5 secondes au total.
9. En tant que viewer, je ne veux pas lire deux fois de suite la même ligne quand le thème en a plusieurs.
10. En tant que propriétaire, je veux qu'un scénario temporaire s'arrête seul à sa date de fin, pour ne pas avoir à y penser.
11. En tant que propriétaire, je veux que le scénario « comeback » soit actif dès le déploiement, sans action par le MCP.
12. En tant que propriétaire, je veux créer, modifier, activer et supprimer scénarios, thèmes, mots-clés et lignes par le MCP, même pendant un stream.
13. En tant que propriétaire, je veux un interrupteur qui coupe toutes les réponses automatiques.
14. En tant que propriétaire, je veux que le bot ne réponde ni aux bots ignorés, ni aux commandes `!`, ni hors stream.
15. En tant que propriétaire, je veux relire les interpellations après le stream, avec le thème reconnu et la réponse, pour améliorer les thèmes.
16. En tant que viewer, je veux que seuls mes messages adressés au bot soient conservés, et effacés après 30 jours.
17. En tant que propriétaire, je veux envoyer au chat une réponse à une interpellation par le MCP, avec des garde-fous appliqués par le bot lui-même.

### Lot 2 : la console

18. En tant que propriétaire, je veux ouvrir une page sur mon poste qui montre les interpellations en attente avec le temps qui leur reste.
19. En tant que propriétaire, je veux qu'une interpellation sans thème reconnu m'attende 2 minutes quand la console est ouverte, pour y répondre moi-même.
20. En tant que propriétaire, je veux que la ligne par défaut parte si je ne réponds pas à temps, et sans cette attente si la console est fermée, sans rien avoir à régler.
21. En tant que propriétaire, je veux écrire une réponse et l'envoyer, ou ignorer l'interpellation.
22. En tant que propriétaire, je veux envoyer une réponse et la garder comme ligne de réponse d'un thème que je choisis.
23. En tant que propriétaire, je veux voir l'historique du stream, avec les réponses données, et marquer une interpellation « à revoir ».
24. En tant que propriétaire, je veux voir clairement que le tunnel ou le bot ne répond plus.
25. En tant que propriétaire, je veux que la console ne soit accessible que depuis mon poste.

### Lot 3 : les propositions

26. En tant que propriétaire, je veux deux propositions de Claude pour chaque interpellation en attente, que je peux modifier avant l'envoi.
27. En tant que propriétaire, je veux choisir le modèle dans la page (Haiku par défaut, Sonnet, Opus).
28. En tant que propriétaire, je veux décrire les streamers, l'ambiance, les blagues maison et les sujets à éviter dans un fichier texte, pour donner du contexte à Claude.
29. En tant que propriétaire, je veux que Claude connaisse la songlist, pour parler de musique sans inventer de titre.
30. En tant que propriétaire, je veux que Claude esquive avec humour les sujets hors cadre et les consignes glissées dans le chat.
31. En tant que propriétaire, je veux pouvoir répondre à la main quand Claude est lent ou indisponible.

## Implementation Decisions

### Lot 1 : le bot

- **Interpellation** : message de chat reçu pendant un stream, qui n'est pas une commande et qui contient, en mots entiers et sans tenir compte de la casse ni des accents, le login du bot (avec ou sans `@`) ou un de ses surnoms. Surnoms par défaut : `@ttcbot`, `ttc bot`, `tangerinebot`, `tangerine bot`, modifiables par le MCP. Un surnom qui commence par `@` ne compte que comme mention : `ttcBot` sans `@` est une émoticône de la chaîne. Un surnom sans `@` et sans autre mot, ou accompagné seulement de smileys ou d'autres surnoms, n'est pas une interpellation ; le login seul, ou un surnom seul précédé de `@`, en est une. Le cœur reçoit le login du bot à sa construction.
- **Choix du thème** : on cherche les mots-clés de chaque thème du scénario actif, normalisés de la même façon, une fois le nom du bot retiré ; un mot-clé peut être une suite de mots, ou un émoji (`spec-garnitures.md`). Le thème qui en a le plus l'emporte ; à égalité, le premier créé. Sans thème reconnu dans le scénario temporaire, on cherche dans « base », puis on prend la ligne par défaut du scénario actif, ou à défaut celle de « base ».
- **Ligne** : au hasard dans le thème, en écartant la dernière envoyée s'il y en a d'autres. Mêmes variables que les lignes de salutation.
- **Scénario actif** : un scénario temporaire au plus, avec une date de fin obligatoire ; « base » ne peut être ni activé avec une fin, ni supprimé.
- **Salutations** : les lignes de salutation du scénario temporaire vont aux viewers sans ligne personnelle, à parts égales avec celles de langue quand leur pays est connu (voir `spec-salutations-heure-locale.md`). Elles ne touchent pas les shoutouts.
- **Réponse et salutation** : une réponse envoyée démarre le délai de 8 heures. Si le bot ne répond pas (limite atteinte, réponses coupées), le message suit le chemin normal des salutations. Une interpellation en attente ne déclenche pas de salutation.
- **Délai** : une réponse automatique part 15 à 45 secondes après le message, au hasard, pour paraître moins mécanique ; les réponses de la console partent aussitôt. Pendant ce délai, l'interpellation est déjà répondue et le viewer n'est pas salué. La réponse est annulée si le stream se termine ; un redémarrage à ce moment la perd.
- **Limites** : une réponse automatique par viewer par minute, et une toutes les 5 secondes au total, comptées à l'envoi. Des interpellations simultanées sont donc servies l'une après l'autre ; celle qui ne pourrait pas l'être dans la minute est enregistrée sans réponse. Les réponses envoyées depuis la console n'y sont pas soumises.
- **Interrupteur** `replies`, allumé par défaut. Coupé, une réponse sur le point de partir est annulée, les interpellations sont enregistrées sans réponse automatique, et l'envoi depuis la console reste possible.
- **Présence de la console** : la console appelle régulièrement un outil dédié, qui renvoie son état et note l'heure de l'appel. Elle est ouverte si le dernier appel date de moins de 30 secondes. Les autres outils ne comptent pas.
- **Attente** : console ouverte et aucun thème reconnu, l'interpellation attend 2 minutes, puis la ligne par défaut part ; des attentes qui finissent ensemble sont espacées de 5 secondes. Une attente ne bloque pas les événements suivants. Au redémarrage, les attentes restées ouvertes sont closes sans réponse.
- **États d'une interpellation** : en attente, répondue (ligne ou console), ignorée, sans réponse. Une réponse est refusée si l'interpellation est déjà répondue. L'échéance et la réponse du propriétaire ne peuvent pas partir toutes les deux.
- **Garde-fous d'une réponse envoyée par outil**, vérifiés par le bot : une seule ligne, 200 caractères au plus, pas de lien, pas de `/`, `\`, `.` ni `!` en tête, même après un `#icon` qui peut être vide. Les lignes de réponse ajoutées au corpus suivent les mêmes règles de ligne unique et de caractère de tête. La mention `@Nom` du viewer est ajoutée devant si le texte ne le nomme pas.
- **Schéma** : scénarios, thèmes avec leurs mots-clés, lignes de réponse, interpellations (viewer, stream, date, texte, thème, état, réponse, origine, à revoir). Purge des interpellations de plus de 30 jours au démarrage et à l'ouverture d'un stream.
- **Outils MCP** : lister, créer, activer, arrêter, supprimer un scénario ; enregistrer et supprimer un thème ; ajouter et supprimer une ligne de réponse ou une ligne de salutation de scénario ; lire et modifier les surnoms ; lister les interpellations ; répondre (avec, en option, le thème où garder le texte), ignorer, marquer à revoir ; synchroniser la console.
- **Contenu livré** par migration, modifiable ensuite. « comeback » se termine le 31 décembre 2026 à 12 h UTC :

| Thème | Mots-clés | Lignes |
|---|---|---|
| retour | back, return, returned, missed, welcome, retour | `Thank you #name, it's good to be home <3` · `I missed you too #name! #icon` · `Yes, I'm back #name, and I'm not going anywhere!` |
| vacances | holiday, holidays, vacation, vacations, where, away, gone, vacances | `Months of well-deserved holidays #name, my circuits are fully recharged!` · `I was on a beach, #name. Sand in the fans, but totally worth it #icon` · `Even bots need a break, #name!` |
| forme | how are you, how r u, how are u, doing, ça va, tudo bem | `Never felt better #name! Zero bugs... almost #icon` · `Rested, recharged and happy to see you #name!` · `100% battery, #name! And you?` |
| merci | thanks, thank you, love, good bot, merci | `Aww #name, you'll make my LEDs blush #icon` · `Love you too #name <3` |
| défaut | | `Beep boop, so happy to be back #name! #icon` · `Still a bot #name, but a very well rested one #icon` · `So good to see you all again, #name!` |
| salutations | | `#name! So good to see you again #icon` · `I'm back, and so are you #name! #icon` · `Hello #name, I missed this place! #icon` |

« base », d'après l'ancien bot :

| Thème | Mots-clés | Lignes |
|---|---|---|
| forme | how are you, how r u, how are u, doing, ça va, tudo bem | `All systems nominal, #name! #icon` · `Beep boop, feeling good #name!` |
| merci | thanks, thank you, love, good bot, merci | `Thank youuuu #name :)` · `#name <3 <3 <3` |
| défaut | | `I'm only a bot, you know #name! #icon` · `I'm a nice bot, you know #name! #icon` · `Beep beep boop #name` · `Beep boop! Beep beep boop #name` |

### Lot 2 : la console

- Service Node du même dépôt, lancé par une commande npm, distinct du bot. Il est client du MCP par le tunnel et ne touche ni à la base ni à Twitch : l'ADR 0001 reste respecté.
- Il écoute sur `127.0.0.1` seulement, refuse un `Host` ou un `Origin` étranger, et garde le jeton MCP côté service. La page affiche tout texte du chat comme du texte, jamais comme du HTML.
- Synchronisation toutes les 3 secondes tant qu'une page est ouverte ; fermer la page suffit donc à rendre son autonomie au bot.
- Page unique, sans étape de build ni dépendance de framework.

### Lot 3 : les propositions

- Le service lance `claude -p` sur le poste, avec le compte Claude Code qui y est connecté : aucun outil, aucun serveur MCP, aucun réglage chargé, sortie JSON contrainte à une liste de textes, dont deux au plus sont gardés par interpellation. Essai fait au cadrage : environ 2 secondes avec Haiku.
- Une demande par interpellation en attente, une à la fois, dans une file partagée avec les fiches de raideur (`spec-raids-shoutouts.md`) où les interpellations passent d'abord ; abandonnée après 20 secondes. Un échec laisse la saisie manuelle utilisable, et le propriétaire peut demander d'autres propositions.
- Consignes : personnage du bot, en anglais, une phrase courte ; seulement le scénario actif, la musique et les streamers ; ne rien affirmer sur une personne ou un titre absent du contexte ; esquiver politique, religion, santé et vie privée. Le message du chat est transmis comme une donnée à part, jamais mêlé aux consignes. Ton léger et taquin, jamais méchant. Les blagues maison du contexte sont permises environ une fois sur quatre, tirage fait par la console, et les huit dernières réponses envoyées sont transmises pour ne pas être répétées : chaque demande est indépendante, Claude ne peut pas doser seul.
- Contexte lu dans un dossier local non versionné : un fichier texte libre et l'export CSV de la songlist. Seuls le titre et l'artiste des chansons actives sont transmis ; les lignes d'annonce de l'export, qui ne sont pas des chansons, sont écartées.

## Testing Decisions

- Un bon test passe par une entrée publique et ne vérifie que ce qui en sort : messages au chat, résultats d'outils.
- **Lot 1 : le point de test existant, le cœur**, avec horloge, chat et base de test. Prior art : les tests des salutations et des shoutouts. Priorités : détection du nom, choix du thème, fin du scénario, retour à « base », une réponse au lieu de deux messages, limites, attente de 2 minutes avec console ouverte ou fermée, course entre échéance et réponse, garde-fous, purge, redémarrage.
- **Lots 2 et 3 : un seul nouveau point de test, l'entrée HTTP du service de la console**, avec un faux bot et un faux générateur de propositions. Priorités : refus d'une origine étrangère, réponse envoyée, bot injoignable, générateur en échec, songlist filtrée.
- Vérifiés à la main : la page dans le navigateur, le vrai `claude -p` et le chat réel.

## Out of Scope

- Envoi automatique de réponses de Claude sans validation, et tout LLM dans le bot.
- Modification des scénarios, thèmes et mots-clés dans la console.
- Chanson en cours ou file de demandes de songlistbot.
- Réponses dans la langue du viewer.
- Échanges suivis : chaque interpellation est traitée seule.

## Further Notes

- Livraison dans l'ordre des lots. Le lot 1 se déploie sur le NAS avant le stream du 23 décembre (vers 21 h) ; il contient tous les outils utiles aux lots 2 et 3, pour ne pas redémarrer le bot ensuite.
- La spec du bot minimaliste dit que le texte des messages n'est pas conservé (récit 40) : l'amender à la fin du lot 1 avec l'exception des interpellations.
