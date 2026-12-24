# Spec : salutations selon la langue et l'heure locale du viewer

**Status:** implemented

## Problem Statement

Le bot connaît le pays et souvent la ville des viewers qui ont fait `!from`, mais il ne s'en sert presque plus pour les saluer. L'ancien bot disait « Good Morning » ou « Boa noite » selon l'heure qu'il était chez le viewer. Les plages horaires de ces lignes n'ont pas été reprises : « Good Morning! » peut sortir à 22 h. Pendant un scénario temporaire, les lignes de langue ne servent plus du tout, et un viewer qui a une ligne personnelle n'est jamais salué dans sa langue. Enfin, deux salutations de suite peuvent avoir le même texte.

## Solution

- Une ligne de langue peut avoir une plage horaire, comparée à l'heure locale du viewer ; sans plage, elle est neutre et sert à toute heure.
- L'heure locale vient du vrai fuseau de la localisation, heure d'été comprise.
- Un viewer dont le pays est reconnu est salué dans sa langue, y compris de temps en temps quand un scénario temporaire est actif ou quand il a une ligne personnelle.
- Le bot ne répète pas la salutation qu'il vient d'envoyer.
- Les lignes du matin, de l'après-midi et du soir existent dans toutes les langues de la table des pays.

## User Stories

1. En tant que viewer qui a fait `!from`, je veux être salué dans la langue de mon pays, pour sentir que le bot me connaît.
2. En tant que viewer localisé, je veux que « Good Morning », « Boa tarde » ou « Buonasera » corresponde à l'heure qu'il est chez moi, pour que la salutation sonne juste.
3. En tant que viewer d'un pays à l'heure d'été, je veux que mon heure soit juste toute l'année.
4. En tant que viewer d'un pays à plusieurs fuseaux, je veux que l'heure soit celle de ma ville, et non celle de la capitale.
5. En tant que viewer localisé, je veux recevoir souvent une ligne à plage, et parfois une ligne neutre, pour que les salutations restent variées.
6. En tant que viewer qui se connecte entre 3 h et 5 h du matin, je veux une ligne neutre, pour ne recevoir ni « bonsoir » ni « bonjour » déplacé.
7. En tant que viewer dont le pays est reconnu mais pas la ville, je veux une ligne neutre, dans ma langue ou en anglais, pour ne pas recevoir une heure devinée.
8. En tant que viewer dont le `!from` n'a pas été reconnu, je veux être salué comme un viewer sans localisation.
9. En tant que viewer sans localisation ni ligne personnelle, je veux être quand même salué, par le scénario temporaire ou par une ligne neutre en anglais.
10. En tant que viewer avec une ligne personnelle et un pays reconnu, je veux recevoir le plus souvent ma ligne personnelle, et parfois une ligne de ma langue.
11. En tant que viewer avec une ligne personnelle sans pays reconnu, je veux toujours recevoir une de mes lignes personnelles, sauf si la seule que j'ai vient de servir à mon shoutout.
12. En tant que viewer localisé, je veux être salué dans ma langue une fois sur deux pendant un scénario temporaire, pour que mon `!from` se voie sans effacer le scénario.
13. En tant que viewer qui change de localisation, je veux que la salutation suivante suive la nouvelle ; après `!forget`, je veux être salué comme un viewer sans localisation.
14. En tant que viewer salué après une attente dans la file, je veux que l'heure retenue soit celle de l'envoi.
15. En tant que viewer du chat, je ne veux pas voir deux fois de suite la même salutation quand le bot a d'autres lignes possibles.
16. En tant que viewer néerlandais ou polonais, je veux être salué dans ma langue, et non toujours en anglais.
17. En tant que viewer d'un pays hispanophone d'Amérique, je veux être salué en espagnol, que je sois du Mexique, du Pérou ou de Cuba.
18. En tant que viewer d'un pays sans langue dans la table (Suisse, Canada, pays nordiques…), je veux être salué en anglais, à mon heure locale.
19. En tant que propriétaire, je veux ajouter par le MCP une ligne de langue avec une plage horaire facultative, pour enrichir les salutations sans toucher au code.
20. En tant que propriétaire, je veux une plage qui passe minuit (18 h à 3 h), pour les lignes du soir.
21. En tant que propriétaire, je veux voir la plage de chaque ligne dans la liste du MCP, pour contrôler ce qui sort et quand.
22. En tant que propriétaire, je veux qu'une plage invalide, ou posée sur une ligne personnelle, soit refusée avec un message clair.
23. En tant que propriétaire, je veux que les lignes déjà en base reçoivent leur plage au déploiement, sans saisie à la main.
24. En tant que propriétaire, je veux que ce déploiement ne touche ni mes lignes personnelles, ni les lignes de langue que j'ai ajoutées.
25. En tant que streamer, je veux que mes shoutouts ne dépendent ni de mon pays ni de l'heure.

## Implementation Decisions

**Vocabulaire.** « Plage horaire » et « neutre » sont définis dans le glossaire. « Localisé » veut dire ici : dont le pays est reconnu.

**Choix du groupe de lignes**, dans cet ordre :

| Viewer | Pays reconnu | Pays non reconnu ou pas de `!from` |
|---|---|---|
| avec ligne personnelle | 80 % personnelle, 20 % langue | personnelle |
| sans, scénario temporaire avec salutations | 50 % langue, 50 % scénario | scénario |
| sans, hors scénario temporaire | langue | anglais, lignes neutres |

La ligne personnelle utilisée par un shoutout du viewer dans les 8 heures précédentes est écartée ; s'il n'en a pas d'autre, il est salué comme un viewer sans ligne personnelle.

La règle des 80/20 vaut aussi pendant un scénario temporaire.

**Choix d'une ligne de langue.** La langue est celle du pays ; si elle n'a aucune ligne possible à cette heure, l'anglais. Les lignes possibles sont les lignes neutres et celles dont la plage contient l'heure locale. S'il existe les deux, tirage à parts égales entre les deux sortes, puis au hasard dans la sorte retenue. Sans coordonnées, lignes neutres seulement. Quand seules des lignes neutres de la langue sont possibles (ville inconnue, ou heure hors de toute plage), tirage à parts égales entre elles et les lignes neutres anglaises.

**Répétition.** Le texte de la dernière salutation envoyée, à n'importe quel viewer et de n'importe quel groupe, est écarté avant le tirage s'il reste une autre ligne dans le groupe. Quand la seule ligne à plage possible est écartée, une ligne neutre la remplace. Le bot garde ce texte en mémoire ; un redémarrage l'oublie.

**Heure locale.** Fuseau trouvé hors ligne à partir des coordonnées par le paquet `@photostructure/tz-lookup` (CC0, sans dépendance), puis heure calculée par les fonctions de date de Node, à partir de l'horloge du cœur et au moment de l'envoi. Si le fuseau ne peut pas être déterminé, le viewer est traité comme sans coordonnées : la salutation part quand même.

**Schéma.** Les lignes de salutation gagnent une heure de début et une heure de fin, facultatives, présentes ensemble ou pas du tout, et réservées aux lignes de langue. Heures entières ; début inclus, fin exclue ; une fin inférieure au début passe minuit.

**Migration.** Elle ajoute les colonnes, puis garantit chaque ligne du tableau ci-dessous : une ligne existante de même langue et de même texte reçoit la plage, une ligne absente est ajoutée. Une base neuve obtient donc les mêmes lignes, et l'import Mongo ne les ajoute pas une seconde fois sans plage. Elle supprime « Bonjour / Bonsoir #name #icon » (fr) et « Buenos días / Buenas tardes #name #icon » (es). Aucune autre ligne n'est modifiée.

| Langue | Texte | Plage | En base |
|---|---|---|---|
| en | `Good Morning! #atname #icon` | 5-12 | oui |
| en | `Good Afternoon!  #atname #icon` (deux espaces) | 12-18 | oui |
| en | `Good Evening!  #atname #icon` (deux espaces) | 18-3 | oui |
| fr | `Bonjour #name! #icon` | 5-18 | oui |
| fr | `Bon après midi #atname #icon` | 12-18 | oui |
| fr | `Bonsoir #atname ! #icon` | 18-3 | oui |
| fr | `Bien le bonsoir #name! #icon` | 18-3 | oui |
| pt | `Bom dia #atname #icon` | 5-12 | non |
| pt | `boa tarde #atname #icon` | 12-18 | oui |
| pt | `#icon Boa noite #atname !` | 18-3 | oui |
| es | `Buenos días #atname #icon` | 5-12 | non |
| es | `Buenas tardes #atname #icon` | 12-20 | non |
| es | `Buenas noches #atname #icon` | 20-3 | non |
| it | `Ciao #atname! #icon` | neutre | oui |
| it | `Buongiorno #atname #icon` | 5-17 | oui |
| it | `Buonasera #atname! #icon` | 17-3 | oui |
| de | `Guten Morgen #atname #icon` | 5-11 | non |
| de | `Guten Tag #atname #icon` | 11-18 | non |
| de | `Guten Abend #atname #icon` | 18-3 | non |
| ja | `おはようございます #atname #icon` | 5-11 | oui |
| ja | `こんにちは #atname #icon` | 11-18 | oui |
| ja | `こんばんは #atname #icon` | 18-3 | oui |
| ja | `やあ #atname #icon` | neutre | non |
| ja | `ようこそ #atname #icon` | neutre | non |
| ru | `Доброе утро #atname #icon` | 5-12 | non |
| ru | `Добрый день #atname #icon` | 12-18 | non |
| ru | `Добрый вечер #atname #icon` | 18-3 | non |
| tr | `Merhaba! #atname #icon` | neutre | oui |
| tr | `Günaydın #atname #icon` | 5-12 | non |
| tr | `İyi günler #atname #icon` | 12-18 | non |
| tr | `İyi akşamlar #atname #icon` | 18-3 | non |
| nl | `Hoi #atname #icon` | neutre | non |
| nl | `Welkom #atname #icon` | neutre | non |
| nl | `Goedemorgen #atname #icon` | 5-12 | non |
| nl | `Goedemiddag #atname #icon` | 12-18 | non |
| nl | `Goedenavond #atname #icon` | 18-3 | non |
| pl | `Cześć #atname #icon` | neutre | non |
| pl | `Witaj #atname #icon` | neutre | non |
| pl | `Dzień dobry #atname #icon` | 5-18 | non |
| pl | `Dobry wieczór #atname #icon` | 18-3 | non |

**Table des pays.** Ajouts en espagnol : Pérou, Cuba, Paraguay, Panama, Guatemala, Honduras, Salvador, Nicaragua, République dominicaine, Porto Rico. Ajout en français : Monaco. Le reste ne change pas.

**Outils MCP.** `add_salutation_line` accepte une heure de début (0 à 23) et une heure de fin (0 à 23), facultatives. Refus avec un message clair : une seule des deux, valeur hors bornes ou non entière, heures égales, plage sur une ligne personnelle. `list_salutation_lines` rend la plage. Changer une plage : supprimer la ligne et la recréer.

**Hasard.** Le cœur reçoit une source de hasard facultative (par défaut, celle de Node), utilisée pour le choix des salutations.

## Testing Decisions

- Un bon test envoie des messages au cœur ou appelle un outil MCP, et ne vérifie que les textes envoyés au chat et les résultats d'outils.
- **Un seul point de test, celui qui existe : le cœur**, avec horloge, chat et base de test. Le banc gagne seulement la source de hasard, pour vérifier les proportions sans test aléatoire.
- Les localisations se créent par `!from`, avec l'échantillon de villes versionné, à compléter si besoin par quelques villes (pays à plusieurs fuseaux, heure d'été).
- Priorités :
  - bornes d'une plage (début inclus, fin exclue) et passage de minuit ;
  - deux viewers de fuseaux différents salués au même instant ; même ville en été et en hiver ;
  - pays sans coordonnées, `!from` non reconnu, viewer sans localisation : jamais de ligne à plage ;
  - chaque case du tableau de choix du groupe, avec et sans scénario temporaire ;
  - tirage entre ligne à plage et ligne neutre, et entre ligne neutre de la langue et ligne neutre anglaise ;
  - pas de répétition, et répétition admise quand il n'y a qu'une ligne ;
  - heure prise à l'envoi quand la file franchit une limite de plage ;
  - refus et affichage des plages par le MCP ;
  - migration sur une base qui contient déjà des lignes : plages posées, pas de doublon, lignes du propriétaire et lignes personnelles intactes.
- Prior art : tests des salutations et des scénarios. Certains supposent que la ligne personnelle ou celle du scénario gagne toujours : les adapter.
- Tests ciblés : salutations, scénarios, schéma, shoutouts.
- Vérifié à la main : une salutation à l'heure locale pendant un vrai stream, après déploiement sur le NAS.

## Out of Scope

- Plage horaire sur les lignes personnelles et les lignes de scénario.
- Outil MCP de modification d'une ligne.
- Heure devinée à partir du pays seul.
- Langue choisie par le viewer ; pays à plusieurs langues.
- Réponses aux interpellations dans la langue du viewer.
- Reprise des plages de l'archive Mongo : l'import continue de les ignorer, et remet les deux lignes doubles s'il est relancé sur une base neuve.
- Shoutouts.

## Further Notes

- Le scénario « comeback » se termine le 31 décembre 2026 à 12 h UTC. Ensuite les lignes de langue servent à toutes les salutations sans ligne personnelle : déployer avant cette date évite les « Good Morning! » du soir.
- Déploiement sur le NAS par reconstruction de l'image, puisqu'une dépendance s'ajoute.
