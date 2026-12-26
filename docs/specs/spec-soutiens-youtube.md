# Spec : soutiens YouTube

**Status:** implemented

## Problem Statement

La chaîne diffuse en simultané sur Twitch et YouTube, souvent par deux lives YouTube parallèles qui ont chacun leur chat. Le bot ne voit pas les soutiens reçus sur YouTube : le propriétaire doit les relever à la main pour ses remerciements.

## Solution

Après le compte rendu d'un stream, le bot relit la rediffusion des chats YouTube diffusés pendant ce stream, enregistre les soutiens YouTube et les poste sur Discord dans un message à part, sans attendre un compte rendu que Discord aurait refusé.

## User Stories

1. En tant que propriétaire, je veux un message Discord des soutiens YouTube après le compte rendu Twitch de chaque stream, pour ne plus les relever à la main.
2. En tant que propriétaire, je veux que tous les lives YouTube diffusés pendant le stream soient relus, pour ne pas manquer ceux du second chat.
3. En tant que propriétaire, je veux que le bot réessaie tant que les rediffusions ne sont pas toutes lisibles, pour recevoir un seul message complet.
4. En tant que propriétaire, je veux les nouveaux membres, les changements de niveau, les abonnements offerts (au nom du donateur), les messages d'ancienneté, les Super Chats, les Super Stickers et les cadeaux en Jewels.
5. En tant que propriétaire, je veux les montants dans leur devise d'origine, avec un total par devise.
6. En tant que propriétaire, je veux qu'aucun message ne soit posté sans soutien ou si la lecture échoue ; l'échec est écrit dans le journal du bot.
7. En tant que propriétaire, je veux retrouver les soutiens YouTube, signalés comme tels, dans les données du remerciement.
8. En tant que propriétaire, je veux relire les soutiens YouTube d'un stream passé par le MCP, et ne les poster que si je le demande.
9. En tant que personne qui soutient la chaîne sur YouTube, je veux que le texte de mes messages ne soit pas conservé.

## Implementation Decisions

- **Port YouTube** : donne les lives de la chaîne diffusés pendant une période, avec leurs soutiens, ou l'indication que la rediffusion d'un live n'est pas lisible. L'adaptateur lit les pages publiques, sans clé d'API, par une voie non documentée. La page de la chaîne ne montre que les lives répertoriés : arriver au bout d'une liste entière suffit, même sans live plus ancien que le stream ; une liste tronquée qui ne remonte pas assez loin est une erreur.
- **Déclenchement** : première lecture 1 minute après la fermeture du stream, puis toutes les heures, jusqu'à 48 heures après : YouTube peut mettre de nombreuses heures à proposer la rediffusion. Aucun live trouvé compte comme « pas encore lisible ». Une lecture en attente reprend après un redémarrage du bot ; passé les 48 heures, elle a droit à un dernier essai.
- **Panne** : elle n'a aucun effet sur le reste du bot. Les soutiens des lives lisibles sont enregistrés même si un autre live ne l'est pas ; le message attend, lui, que tous le soient.
- **Un live pour plusieurs streams** (Twitch coupé plus de 15 minutes, YouTube non) : un soutien reçu avant le début du stream suivant compte pour le stream d'avant.
- **Schéma** : une table des soutiens YouTube, sans doublon grâce à l'identifiant du message, et une table des streams relus. Nom et identifiant de la chaîne YouTube, sans lien avec un viewer.
- **Message** : titre et catégories en gras, total de chaque catégorie entre parenthèses, tri décroissant, caractères de mise en forme échappés dans les pseudos. Par exemple : `- **Super Chats ($145.00, €5.00)**: some\_name $100.00, …`.
- **Remerciement** : une liste commune, où chaque soutien porte sa plateforme (`twitch` ou `youtube`) et, sur YouTube, sa devise. Le classement mensuel ne compte pas les soutiens YouTube.
- **MCP** : `read_youtube_supports` relit un stream terminé (le dernier par défaut) ; `publish` le poste sur Discord, seulement si tous les lives sont lisibles.
- **Configuration** : `YOUTUBE_CHANNEL`, facultative, identifiant de la chaîne YouTube.

## Testing Decisions

- Le cœur, avec un faux port YouTube ; et la lecture des pages, en fonctions pures, sur des extraits aux noms inventés ; la recherche des lives d'un stream, par le port YouTube avec un faux réseau.
- L'accès réel à YouTube se vérifie à la main.

## Out of Scope

- Lecture en direct, écriture dans le chat YouTube, présences et commandes YouTube.
- Un soutien relevé après la publication d'un remerciement qui couvre déjà sa date ne revient pas dans le suivant.
