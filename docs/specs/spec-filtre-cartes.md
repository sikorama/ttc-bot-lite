# Spec : cartes des viewers présents dans une période

**Status:** implemented

## Problem Statement

Les cartes des viewers et la répartition par pays montrent tous les viewers localisés, soit plusieurs milliers de personnes dont la plupart, reprises de l'ancien bot, n'écrivent plus dans le chat. Le propriétaire ne peut pas montrer d'où viennent les viewers qui suivent la chaîne en ce moment, ni ceux d'un mois donné.

## Solution

Le propriétaire peut donner une période quand il demande les images : elles ne comptent alors que les viewers localisés qui ont une présence dans cette période, et le disent dans leur sous-titre. Sans période, elles restent telles qu'elles sont. L'option existe dans l'aperçu, dans la publication sur Discord et dans la commande qui écrit les images dans un dossier.

## User Stories

1. En tant que propriétaire, je veux une carte des viewers présents depuis une date, afin de montrer la communauté du moment.
2. En tant que propriétaire, je veux une carte des viewers présents entre deux dates, afin de montrer celle d'un mois ou d'un événement passé.
3. En tant que propriétaire, je veux que la date de fin soit comprise dans la période, afin de demander décembre par « du 1er au 31 ».
4. En tant que propriétaire, je veux qu'une période sans date de fin aille jusqu'à maintenant, stream en cours compris, afin de publier une carte pendant un stream.
5. En tant que propriétaire, je veux qu'un stream compte en entier au jour (UTC) où il commence, afin que la carte d'un mois et le classement mensuel parlent des mêmes streams.
6. En tant que propriétaire, je veux obtenir la carte complète, inchangée, quand je ne donne aucune période, afin de ne rien perdre de l'existant.
7. En tant que propriétaire, je veux que la même période s'applique aux cinq vues d'une demande, afin que les chiffres d'un message Discord s'accordent.
8. En tant que propriétaire, je veux que l'aperçu et la publication acceptent la même période, afin que ce que j'ai vérifié soit ce qui part.
9. En tant que propriétaire, je veux qu'un viewer localisé par l'ancien bot compte dès qu'il a une présence dans la période, quelle que soit la date de sa localisation, afin de ne pas lui redemander sa ville.
10. En tant que propriétaire, je veux qu'un viewer présent à plusieurs streams de la période ne compte qu'une fois, afin que les cercles comptent des personnes.
11. En tant que propriétaire, je veux qu'un viewer vu seulement hors stream ne compte pas dans une période, afin de suivre la définition d'une présence.
12. En tant que propriétaire, je veux que les bots ignorés restent exclus, avec ou sans période.
13. En tant que viewer du Discord, je veux lire la période sur l'image, afin de ne pas la confondre avec la carte complète.
14. En tant que viewer du Discord, je veux que l'image n'annonce pas une période plus longue que celle que les données couvrent, afin de ne pas être trompé.
15. En tant que propriétaire, je veux que l'outil me dise quand il a raccourci la période au premier stream enregistré, afin de comprendre la date affichée.
16. En tant que propriétaire, je veux qu'une période entièrement antérieure au premier stream enregistré soit refusée avec un message clair, afin de ne pas publier une carte vide par erreur.
17. En tant que propriétaire, je veux qu'une date mal écrite ou impossible, une fin avant le début ou une fin sans début soient refusées avec un message clair, sans rien poster.
18. En tant que propriétaire, je veux qu'une période valide sans aucun viewer dans une vue produise quand même l'image, afin que la demande n'échoue pas pour une région vide.
19. En tant que viewer du Discord, je veux que les cercles d'une carte peu remplie restent modestes, afin qu'un groupe de deux personnes ne ressemble pas à une foule.
20. En tant que propriétaire, je veux donner la période à la commande `render-images`, afin d'obtenir les mêmes images dans un dossier sans passer par le MCP.

## Implementation Decisions

- **Outils MCP** : `preview_localisation_images` et `publish_localisation_images` gagnent deux arguments facultatifs, `from` et `to`, au format `AAAA-MM-JJ`. Leur description parle de présence et de jours UTC.
- **Commande** : `render-images` gagne `--from` et `--to`, avec les mêmes règles et les mêmes refus. Le README est complété.
- **Un seul lecteur de période**, partagé par les outils et la commande : il valide les deux dates, applique le raccourcissement et donne les bornes, le texte à afficher et l'indication de raccourcissement.
- **Bornes** : du début du jour `from` à la fin du jour `to`, en UTC, comparées au début des streams, comme dans le classement mensuel. Une date `to` future est acceptée ; une date `from` future est refusée.
- **Viewers retenus** : ceux qui ont au moins une présence à un stream de la période. La dernière activité connue du viewer ne sert pas. La condition s'ajoute à celle des bots ignorés, dans la requête qui alimente toutes les vues ; les règles de chaque vue (coordonnées, pays, emprise) ne changent pas.
- **Raccourcissement** : si `from` précède le jour du premier stream enregistré, la période commence ce jour-là. Si `to` le précède, ou si aucun stream n'est enregistré, la demande est refusée.
- **Résultat des outils** : avec une période, l'aperçu et la publication renvoient aussi `period`, soit les dates retenues (`from`, et `to` ou null) et `shortened`, vrai si le début a été avancé au premier stream. Sans période, le résultat ne change pas. La commande écrit la même indication dans la console.
- **Texte de l'image** : le titre ne change pas ; la période passe en tête du sous-titre, suivie de « · » puis du texte existant. Formes, en anglais :
  - sans fin : `Seen in chat since Dec 23, 2026` ;
  - même année : `Seen in chat Dec 1 – Dec 31, 2026` ;
  - deux années : `Seen in chat Dec 23, 2026 – Jan 5, 2027` ;
  - un seul jour : `Seen in chat on Dec 24, 2026`.
- **Taille des cercles** : avec une période seulement, le rayon maximal est réduit quand le plus gros groupe de l'image est sous un seuil, d'autant plus que ce groupe est petit, sans passer sous le rayon minimal. Les cercles et leur légende suivent la même échelle. Sans période, l'échelle ne change pas, même pour une région peu peuplée. Le seuil se règle sur un aperçu réel.
- **Schéma** : pas de migration ; les présences et les streams portent déjà tout.
- **Glossaire** : « Carte des viewers » et « Répartition par pays » couvrent déjà les deux cas ; ne pas introduire « viewer actif ».
- **Fin d'implémentation** : retirer « Filtre par période » de `docs/improvements/cartes.md`, et corriger dans la spec des cartes des viewers les passages « Pas de filtre par période » et hors périmètre.

## Testing Decisions

- Un bon test passe par l'interface publique et vérifie ce qui s'observe : résumé, sous-titre, refus, fichiers reçus par le faux Discord. Ni géométrie du SVG, ni pixels du PNG.
- **Seam principal, existant : les deux outils appelés sur le cœur de test**, avec des streams et des messages simulés à l'horloge du harnais. À couvrir : présence dans et hors de la période, viewer présent à plusieurs streams, viewer vu hors stream, stream à cheval sur minuit UTC, stream en cours, localisation antérieure à la période, bots ignorés, cinq vues sur la même période, formes du sous-titre, raccourcissement signalé, chaque refus, région vide, résultat inchangé sans période, publication identique à l'aperçu et rien de posté après un refus.
- **Seam secondaire, existant : la commande `render-images` lancée sur une base de test** : un cas avec période, un refus sans fichier écrit.
- Aucun nouveau seam. Art antérieur : `test/cartes/` pour les outils et la commande, `test/monthly-ranking.test.ts` pour les bornes en UTC.
- **Vérifié à la main** : taille des cercles et lisibilité du sous-titre, par un aperçu sur la base réelle ; la carte complète garde son aspect.

## Out of Scope

- Publication automatique, par exemple en début de mois (notée dans `docs/improvements/cartes.md`).
- Comparaison de deux périodes sur une même image.
- Reprise de présences antérieures au premier stream enregistré.
- Seuil d'assiduité (nombre de messages ou de streams) pour compter un viewer.

## Further Notes

- Le premier stream enregistré est celui du 23 décembre 2026. Au cadrage, 50 viewers placés sur la carte ont une présence : les cartes filtrées se rempliront au fil des streams.
