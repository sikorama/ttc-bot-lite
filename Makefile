# Exploitation du bot en conteneur (voir README.md, section « Docker »).
# Les valeurs ci-dessous se règlent à l'appel (make up DATA_DIR=/srv/ttc-bot),
# dans l'environnement ou dans .env, par ordre de priorité.

# Valeur d'une variable dans .env, sans charger le reste du fichier (secrets).
env_file = $(shell sed -n 's/^$(1)=//p' .env 2>/dev/null | tail -n 1 | tr -d "\r\"'")

# BOT : nom de l'image et du conteneur (le service de compose.yml, lui, s'appelle toujours « bot »).
BOT        ?= $(or $(call env_file,BOT),ttc-bot)
DATA_DIR   ?= $(or $(call env_file,DATA_DIR),./data)
BACKUP_DIR ?= $(or $(call env_file,BACKUP_DIR),$(DATA_DIR)/backups)
CITIES_DIR ?= $(or $(call env_file,CITIES_DIR),./cities)
CITIES_CSV ?= $(or $(call env_file,CITIES_CSV),worldcities.csv)
SERVER     ?= $(call env_file,SERVER)
MCP_PORT   ?= $(or $(call env_file,MCP_PORT),8787)

export BOT DATA_DIR BACKUP_DIR CITIES_DIR
export BOT_UID := $(shell id -u)
export BOT_GID := $(shell id -g)

COMPOSE := docker compose
RUN     := $(COMPOSE) run --rm --no-deps bot

.DEFAULT_GOAL := help
.PHONY: help build image up down restart status logs shell import-cities backup images update tunnel test check-env

help: ## Liste les commandes
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-14s %s\n", $$1, $$2}'

build: ## Construit l'image
	$(COMPOSE) build

image: ## Construit seulement l'image BOT, sans compose (lancement géré ailleurs)
	docker build -t $(BOT) .

up: check-env $(DATA_DIR) $(BACKUP_DIR) ## Démarre le bot en arrière-plan (ou le recrée après un build)
	$(COMPOSE) up -d

down: ## Arrête et supprime le conteneur (les données restent)
	$(COMPOSE) down

restart: ## Redémarre le bot
	docker restart $(BOT)

status: ## État du conteneur
	$(COMPOSE) ps

logs: ## Suit les journaux du bot
	docker logs -f --tail 200 $(BOT)

shell: ## Ouvre un shell dans le conteneur en marche
	docker exec -it $(BOT) sh

import-cities: check-env $(DATA_DIR) $(BACKUP_DIR) ## Importe les villes (CITIES_DIR/CITIES_CSV), bot arrêté le temps de l'import
	@test -f "$(CITIES_DIR)/$(CITIES_CSV)" || { echo "Fichier absent : $(CITIES_DIR)/$(CITIES_CSV) (à télécharger sur simplemaps.com)"; exit 1; }
	$(COMPOSE) stop bot
	$(RUN) node src/importCities.ts /cities/$(CITIES_CSV)
	$(COMPOSE) up -d

backup: ## Sauvegarde la base à chaud dans BACKUP_DIR (monté sur /backups)
	docker exec $(BOT) node -e "new (require('better-sqlite3'))(process.env.DATABASE_PATH, { readonly: true }).backup('/backups/ttc-bot-' + new Date().toISOString().replace(/[:.]/g, '-') + '.sqlite').then(() => console.log('Sauvegarde faite'))"

images: ## Génère les cartes des viewers dans DATA_DIR/images (VIEWS="world europe", SVG=1), bot en marche
	docker exec $(BOT) node src/renderImages.ts $(if $(filter 1,$(SVG)),--svg) $(VIEWS)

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

$(DATA_DIR) $(BACKUP_DIR):
	mkdir -p $@
