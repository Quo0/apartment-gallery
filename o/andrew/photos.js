window.PHOTOS = {
 "rooms": [
  {
   "id": "kitchen-living-room",
   "label": "Кухня-гостиная",
   "code": "L",
   "thumb": 3
  },
  {
   "id": "hall",
   "label": "Коридор",
   "code": "H",
   "thumb": 3
  }
 ],
 "sets": [
  {
   "id": "kitchen-walnut",
   "label": "Кухня: орех и белый",
   "note": "Пеналы, нижние шкафы и остров — тёмный орех, верхние шкафы белые, фартук — белая глянцевая плитка 65×200",
   "thumb": null
  },
  {
   "id": "kitchen-blue-light-wood",
   "label": "Кухня: синий и светлое дерево",
   "note": "Нижние шкафы и остров — светлое дерево, верхние шкафы и пеналы белые, арки серо-голубые, стулья терракотовые; кадры нейросети по рендерам «Кухня: орех и белый»",
   "thumb": null
  },
  {
   "id": "rusty-red-oak-chairs",
   "label": "Rusty Red + дубовые кресла",
   "note": "Кухня Rusty Red, круглый белый стол, кресла из фанеры: дуб и сине-серые подушки",
   "thumb": null
  },
  {
   "id": "dusty-blue-kitchen",
   "label": "Сине-серая кухня, коричневые арки",
   "note": "Весь гарнитур сине-серый, арки к кухне и лоджии — Rusty Red, стулья — дуб",
   "thumb": null
  },
  {
   "id": "brown-island",
   "label": "Белая кухня, коричневые арки и остров",
   "note": "Акцент Rusty Red только на арках и острове, остальной гарнитур белый, фартук — розовая плитка ручной формовки, стулья — дуб и сине-серые подушки",
   "thumb": null
  },
  {
   "id": "hall-brown-accent",
   "label": "Прихожая: коричневый акцент",
   "note": "Белая кухня, коричневые арки и остров; в прихожей портал входа, стены, ниши щитов и спинка ниши с банкеткой Rusty Red, как арки кухни-гостиной",
   "thumb": null
  },
  {
   "id": "hall-blue-accent-all-blue",
   "label": "Прихожая: всё серо-голубое",
   "note": "Портал и откос входной двери, стена у зеркала, короб зеркала и спинка ниши с банкеткой серо-голубые, как рамы в «Голубом акценте»; внутренняя рамка зеркала белая",
   "thumb": null
  }
 ],
 "cams": {
  "kitchen-living-room": [
   {
    "id": "living-cam-hall",
    "label": "От коридора",
    "no": 1
   },
   {
    "id": "living-cam-window",
    "label": "От окна гостиной на кухню",
    "no": 2
   },
   {
    "id": "kitchen-cam-table",
    "label": "От обеденного стола на кухню",
    "no": 3
   },
   {
    "id": "kitchen-cam-living",
    "label": "Из гостиной на торец кухни",
    "no": 4
   },
   {
    "id": "kitchen-cam-sink",
    "label": "Из прохода на мойку и пеналы",
    "no": 5
   },
   {
    "id": "kitchen-cam-vitrine",
    "label": "Из гостиной на витрину и портал",
    "no": 6
   },
   {
    "id": "kitchen-cam-island",
    "label": "От обеденного стола на остров и рабочую зону",
    "no": 7
   },
   {
    "id": "kitchen-cam-hob",
    "label": "От мойки через варочную панель и духовку острова на обеденный стол и окно",
    "no": 8
   },
   {
    "id": "living-cam-dining",
    "label": "От окна кухни через обеденный стол на кухню и порталы",
    "no": 9
   },
   {
    "id": "living-cam-desks",
    "label": "От рабочих столов на кухню, остров и обеденный стол",
    "no": 10
   },
   {
    "id": "living-cam-sofa",
    "label": "От арки на диван, полку с проектором и фикус",
    "no": 11
   }
  ],
  "hall": [
   {
    "id": "hall-cam-entry",
    "label": "От входной двери",
    "no": 1
   },
   {
    "id": "hall-cam-corridor",
    "label": "Вдоль коридора",
    "no": 2
   },
   {
    "id": "hall-cam-portal",
    "label": "Из коридора через портал на вход",
    "no": 3
   },
   {
    "id": "hall-cam-mirror",
    "label": "От входа на зеркало, полки и кладовую",
    "no": 4
   },
   {
    "id": "hall-cam-top",
    "label": "Сверху на входную зону: банкетка, пуф, входная дверь",
    "no": 5
   },
   {
    "id": "hall-cam-cabinets",
    "label": "От входной двери на шкафы, банкетку и коридор",
    "no": 6
   },
   {
    "id": "hall-cam-lights",
    "label": "От входной двери снизу: полки с подсветкой, кладовая, светильники",
    "no": 7
   }
  ]
 },
 "letters": {
  "kitchen-living-room": {
   "kitchen-walnut": "A",
   "kitchen-blue-light-wood": "B",
   "rusty-red-oak-chairs": "C",
   "dusty-blue-kitchen": "D",
   "brown-island": "E"
  },
  "hall": {
   "brown-island": "A",
   "hall-brown-accent": "B",
   "hall-blue-accent-all-blue": "C"
  }
 },
 "has": {
  "brown-island": {
   "hall": [
    "hall-cam-cabinets",
    "hall-cam-corridor",
    "hall-cam-entry",
    "hall-cam-lights",
    "hall-cam-mirror",
    "hall-cam-portal",
    "hall-cam-top"
   ],
   "kitchen-living-room": [
    "kitchen-cam-hob",
    "kitchen-cam-island",
    "kitchen-cam-living",
    "kitchen-cam-sink",
    "kitchen-cam-table",
    "kitchen-cam-vitrine",
    "living-cam-desks",
    "living-cam-dining",
    "living-cam-hall",
    "living-cam-sofa",
    "living-cam-window"
   ]
  },
  "dusty-blue-kitchen": {
   "kitchen-living-room": [
    "kitchen-cam-hob",
    "kitchen-cam-island",
    "kitchen-cam-living",
    "kitchen-cam-sink",
    "kitchen-cam-table",
    "kitchen-cam-vitrine",
    "living-cam-desks",
    "living-cam-dining",
    "living-cam-hall",
    "living-cam-sofa",
    "living-cam-window"
   ]
  },
  "hall-blue-accent-all-blue": {
   "hall": [
    "hall-cam-cabinets",
    "hall-cam-corridor",
    "hall-cam-entry",
    "hall-cam-lights",
    "hall-cam-mirror",
    "hall-cam-portal",
    "hall-cam-top"
   ]
  },
  "hall-brown-accent": {
   "hall": [
    "hall-cam-cabinets",
    "hall-cam-corridor",
    "hall-cam-entry",
    "hall-cam-lights",
    "hall-cam-mirror",
    "hall-cam-portal",
    "hall-cam-top"
   ]
  },
  "kitchen-blue-light-wood": {
   "kitchen-living-room": [
    "kitchen-cam-island",
    "kitchen-cam-living",
    "kitchen-cam-sink",
    "kitchen-cam-table",
    "kitchen-cam-vitrine",
    "living-cam-desks",
    "living-cam-dining",
    "living-cam-hall",
    "living-cam-sofa",
    "living-cam-window"
   ]
  },
  "kitchen-walnut": {
   "kitchen-living-room": [
    "kitchen-cam-island",
    "kitchen-cam-living",
    "kitchen-cam-sink",
    "kitchen-cam-table",
    "kitchen-cam-vitrine",
    "living-cam-desks",
    "living-cam-dining",
    "living-cam-hall",
    "living-cam-sofa",
    "living-cam-window"
   ]
  },
  "rusty-red-oak-chairs": {
   "kitchen-living-room": [
    "kitchen-cam-island",
    "kitchen-cam-living",
    "kitchen-cam-sink",
    "kitchen-cam-table",
    "kitchen-cam-vitrine",
    "living-cam-desks",
    "living-cam-dining",
    "living-cam-hall",
    "living-cam-sofa",
    "living-cam-window"
   ]
  }
 },
 "stamps": {},
 "stale": {}
};
