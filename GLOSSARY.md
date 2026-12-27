# TTC Bot

Bot Twitch minimaliste de la chaîne The Tangerine Club : il salue les viewers, enregistre leur localisation et les soutiens, et produit les remerciements de la chaîne.

## Viewers

**Viewer** :
Personne qui écrit dans le chat de la chaîne, identifiée par son identifiant Twitch ; son login et son nom affiché peuvent changer.
_Avoid_ : user, utilisateur, chatter

**Mod** :
Viewer qui porte le badge de modérateur de la chaîne ; le broadcaster a les mêmes droits dans le chat, mais n'est pas remercié comme mod.
_Avoid_ : modérateur (en code), admin

**Propriétaire** :
Personne qui gère le bot et utilise la console ; mod de la chaîne, elle n'est pas le broadcaster.
_Avoid_ : owner (sauf en code), admin, streamer

**Localisation** :
Ville et pays qu'un viewer a déclarés avec `!from`.
_Avoid_ : location, position, pin

## Streams

**Stream** :
Une diffusion en direct de la chaîne ; une interruption de moins de 15 minutes ne la termine pas.
_Avoid_ : live, session, émission

**Présence** :
Le fait qu'un viewer a écrit au moins un message pendant un stream ; hors stream, il n'y a pas de présence.
_Avoid_ : join, participation, viewer actif

**Raid** :
Arrivée sur la chaîne des viewers d'un autre streamer, le raideur, envoyés par lui à la fin de sa propre diffusion.
_Avoid_ : host

## Soutiens

**Soutien** :
Contribution datée d'un viewer à la chaîne : sub, resub, gift, bits ou tip.
_Avoid_ : event, subevent, donation

**Gift** :
Sub offert par un viewer (le donateur) à un autre ; c'est le donateur qui est remercié.
_Avoid_ : giftsub, subgift

**Soutien YouTube** :
Contribution payante reçue dans le chat YouTube de la chaîne (abonnement payant, Super Chat, Super Sticker, cadeau en Jewels), au nom d'une chaîne YouTube et non d'un viewer.
_Avoid_ : don YouTube, sponsor

**Live YouTube** :
Diffusion de la chaîne sur YouTube, avec son propre chat ; un stream peut en avoir plusieurs, en parallèle ou à la suite.
_Avoid_ : stream YouTube, vidéo

## Messages du bot

**Salutation** :
Message du bot qui accueille un viewer, au plus une fois toutes les 8 heures par viewer.
_Avoid_ : greet, greeting, welcome

**Ligne de salutation** :
Texte modèle d'une salutation, soit personnel (propre à un viewer), soit de scénario (le temps d'un scénario temporaire), soit de langue (choisi d'après le pays de sa localisation).
_Avoid_ : greet message, template

**Plage horaire** :
Heures locales du viewer pendant lesquelles une ligne de salutation peut servir ; une ligne sans plage est dite neutre et sert à toute heure.
_Avoid_ : créneau, moment, période

**Shoutout** :
Message du bot qui recommande la chaîne d'un autre streamer, déclenché par le `!so` d'un mod ou par un raid.
_Avoid_ : SO, promo

**Ligne de shoutout** :
Texte modèle d'un shoutout, commun à tous les streamers qui n'ont pas de ligne de salutation personnelle donnant le lien de leur chaîne.
_Avoid_ : ligne par défaut, ligne de raid

**Interpellation** :
Message d'un viewer adressé au bot pendant un stream, parce qu'il le mentionne ou le nomme ; c'est le seul message du chat dont le texte est enregistré en base.
_Avoid_ : mention, question, ping

**Message au propriétaire** :
Message d'un viewer adressé au propriétaire, parce qu'il le mentionne ou le nomme, pendant un stream ou non ; le bot n'y répond jamais. Un même message peut être aussi une interpellation.
_Avoid_ : interpellation (réservé au bot), mention, ping

**Réponse** :
Message du bot qui répond à une interpellation, tiré d'une ligne de réponse ou envoyé depuis la console ; elle tient lieu de salutation si le viewer n'a pas encore été salué.
_Avoid_ : réplique (en code : `reply`)

**Scénario** :
Ensemble nommé de thèmes et de lignes de salutation qui donne au bot son sujet du moment ; un scénario temporaire au plus est actif, jusqu'à sa date de fin, et le scénario permanent « base » sert le reste du temps.
_Avoid_ : script, mode, campagne

**Thème** :
Sujet d'un scénario, reconnu dans une interpellation par ses mots-clés ; le thème par défaut, sans mot-clé, sert quand aucun autre n'est reconnu.
_Avoid_ : topic, catégorie, intention

**Ligne de réponse** :
Texte modèle d'une réponse, rattaché à un thème.
_Avoid_ : phrase, template

**Variable** :
Mot précédé de `#` dans un texte modèle du bot, remplacé à l'envoi : par le nom du viewer, une émoticône, ou un élément d'une garniture (`#cheese`, ou `#some_cheese` pour sa portion).
_Avoid_ : mot-clé (réservé aux thèmes), tag, hashtag, placeholder

**Garniture** :
Liste nommée d'éléments de même nature (fromages, fruits, cookies), dont un est tiré au hasard à la place de sa variable.
_Avoid_ : thème (réservé aux scénarios), catégorie, liste de mots

**Élément** :
Entrée d'une garniture, avec son nom seul (« Comté ») et sa portion, la tournure qui permet de l'offrir (« a slice of Comté »).
_Avoid_ : mot, item (sauf en code), valeur

**Variable générique** :
Variable qui tire d'abord une garniture, selon des proportions communes à tout le bot, puis un élément de celle-ci (`#food` donne un fromage, un fruit ou un cookie).
_Avoid_ : méta-thème, super-garniture

**Console** :
Page locale du propriétaire où il voit les interpellations et les messages qui lui sont adressés, valide ou écrit les réponses, relit l'historique et présente les raideurs ; le bot fonctionne sans elle.
_Avoid_ : interface, dashboard, admin

**Proposition** :
Texte suggéré par Claude dans la console, réponse à une interpellation ou ligne pour un raideur, qui n'est envoyé ou enregistré qu'après validation du propriétaire.
_Avoid_ : suggestion, brouillon

**Fiche de raideur** :
Ce que la console montre d'un raideur sans ligne de salutation personnelle donnant le lien de sa chaîne, pour que le propriétaire lui en écrive une.
_Avoid_ : carte (réservé à la carte des viewers), profil

## Productions

**Compte rendu de stream** :
Récapitulatif automatique des soutiens et des présences d'un stream, publié sur Discord après sa fin.
_Avoid_ : report, résumé

**Remerciement** :
Message rédigé à la demande qui remercie les soutiens et les mods depuis le remerciement précédent, publié après relecture.
_Avoid_ : weekly thanks, thank you message

**Classement mensuel** :
Classement des viewers d'un mois calendaire, par catégorie de soutien et par nombre de streams avec présence.
_Avoid_ : leaderboard, top, score

**Carte des viewers** :
Image du monde ou d'une région où les localisations des viewers sont regroupées par zone, la taille de chaque cercle donnant le nombre de viewers ; elle montre tous les viewers localisés, ou ceux qui ont une présence dans une période donnée.
_Avoid_ : heatmap, map des stats

**Répartition par pays** :
Classement des pays par nombre de viewers dont la localisation est dans ce pays, parmi tous les viewers localisés ou ceux qui ont une présence dans une période donnée.
_Avoid_ : stats pays, top pays
