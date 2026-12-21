# Exploitation du bot en conteneur (voir README.md, section « Docker »).
# Les valeurs ci-dessous se surchargent à l'appel : make up DATA_DIR=/srv/ttc-bot

DATA_DIR   ?= ./data
CITIES_DIR ?= ./cities
CITIES_CSV ?= worldcities.csv
SERVER     ?=
MCP_PORT   ?= 8787

export DATA_DIR CITIES_DIR
export BOT_UID := $(shell id -u)
export BOT_GID := $(shell id -g)

COMPOSE := docker compose
RUN     := $(COMPOSE) run --rm --no-deps bot

.DEFAULT_GOAL := help
.PHONY: help build up down restart status logs shell import-cities backup images update tunnel test check-env

help: ## Liste les commandes
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-14s %s\n", $$1, $$2}'

build: ## Construit l'image
	$(COMPOSE) build

up: check-env $(DATA_DIR) ## Démarre le bot en arrière-plan (ou le recrée après un build)
	$(COMPOSE) up -d

down: ## Arrête et supprime le conteneur (les données restent)
	$(COMPOSE) down

restart: ## Redémarre le bot
	$(COMPOSE) restart bot

status: ## État du conteneur
	$(COMPOSE) ps

logs: ## Suit les journaux du bot
	$(COMPOSE) logs -f --tail 200 bot

shell: ## Ouvre un shell dans le conteneur en marche
	$(COMPOSE) exec bot sh

import-cities: check-env $(DATA_DIR) ## Importe les villes (CITIES_DIR/CITIES_CSV), bot arrêté le temps de l'import
	@test -f "$(CITIES_DIR)/$(CITIES_CSV)" || { echo "Fichier absent : $(CITIES_DIR)/$(CITIES_CSV) (à télécharger sur simplemaps.com)"; exit 1; }
	$(COMPOSE) stop bot
	$(RUN) node src/importCities.ts /cities/$(CITIES_CSV)
	$(COMPOSE) up -d

backup: ## Sauvegarde la base à chaud dans DATA_DIR/backups/
	mkdir -p $(DATA_DIR)/backups
	$(COMPOSE) exec bot node -e "new (require('better-sqlite3'))(process.env.DATABASE_PATH, { readonly: true }).backup('/data/backups/ttc-bot-' + new Date().toISOString().replace(/[:.]/g, '-') + '.sqlite').then(() => console.log('Sauvegarde faite'))"

images: ## Génère les cartes des viewers dans DATA_DIR/images (VIEWS="world europe", SVG=1), bot en marche
	$(COMPOSE) exec bot node src/renderImages.ts $(if $(filter 1,$(SVG)),--svg) $(VIEWS)

update: ## Récupère le code, reconstruit l'image et relance le bot
	git pull --ff-only
	$(MAKE) build up

tunnel: ## Sur la machine du propriétaire : tunnel vers le MCP (make tunnel SERVER=user@hote)
	@test -n "$(SERVER)" || { echo "Usage : make tunnel SERVER=utilisateur@hote"; exit 1; }
	ssh -N -L $(MCP_PORT):127.0.0.1:$(MCP_PORT) $(SERVER)

test: ## Lance la suite de tests (hors conteneur, Node 22.18+)
	npm test

check-env:
	@test -f .env || { echo "Fichier .env absent : voir README.md, section « Lancer le bot »"; exit 1; }

$(DATA_DIR):
	mkdir -p $@
