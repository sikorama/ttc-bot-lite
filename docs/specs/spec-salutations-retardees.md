# Spec : salutations retardées et tirées au sort

**Status:** implemented

## Problem Statement

Le bot salue chaque viewer dès son premier message, aussitôt et à tous les coups : le procédé se voit.

## Solution

Le bot attend un moment au hasard avant de saluer, et ne salue qu'un viewer sur deux, sauf les raideurs, toujours salués. Ses réponses automatiques tardent aussi un peu plus.

## User Stories

1. En tant que viewer, je veux que la salutation arrive un moment après mon message, pour qu'elle paraisse naturelle.
2. En tant que propriétaire, je veux que le bot ne salue pas tout le monde, pour qu'il ne paraisse pas mécanique.
3. En tant que raideur, je veux être salué à coup sûr.
4. En tant que viewer qui s'adresse au bot pendant l'attente, je veux une réponse et non une réponse plus une salutation.
5. En tant que propriétaire, je veux pouvoir garantir la salutation d'un viewer par le MCP.

## Implementation Decisions

- **Attente** : de 30 secondes à 2 minutes, au hasard. Les 10 secondes entre deux salutations s'y ajoutent si besoin.
- **Tirage** : une chance sur deux, au premier message. Un refus vaut 8 heures ; une acceptation vaut jusqu'à la salutation ou la réponse qui en tient lieu. Le tirage est en base : un redémarrage ne le refait pas, mais perd l'attente en cours, qui repart au message suivant.
- **Raideur** : quiconque a un raid enregistré par le bot, même plus ancien ; il attend comme les autres. Aucune autre exception : une ligne personnelle n'évite pas le tirage.
- **Fin de l'attente** : rien n'est envoyé si le stream est clos, si les salutations sont coupées, ou si le viewer a eu ou va avoir une réponse. Si cette réponse est finalement annulée ou ignorée, la salutation n'est pas reprise : une nouvelle attente part au message suivant du viewer.
- **`reset_salutation_delay`** efface le délai de 8 heures et force le tirage : le viewer est salué après son message suivant.
- **Réponses automatiques** : de 15 à 45 secondes ; une réponse qui ne pourrait pas partir dans la minute est abandonnée (`spec-scenarios-console.md`).
- **Immédiats** : shoutouts et réponses de la console.
- Les durées et la part de viewers salués sont fixées à la construction du cœur, sans réglage par le MCP.

## Testing Decisions

- Le cœur, avec une fausse horloge, un faux chat et une source de tirage contrôlée.

## Out of Scope

- Réglage en direct de l'attente ou de la part de viewers salués.
