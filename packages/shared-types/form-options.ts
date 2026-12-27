export const exerciseNames = [
  'Back squat','Barbell bench press','Barbell row','Bodyweight squat','Cable face pull','Cable row',
  'Calf raise','Chest press machine','Cycling','Dead bug','Deadlift','Dumbbell bench press','Dumbbell biceps curl',
  'Dumbbell lateral raise','Dumbbell row','Elliptical','Farmer carry','Glute bridge','Goblet squat','Hip thrust',
  'Incline dumbbell press','Jump rope','Kettlebell swing','Lat pulldown','Leg curl','Leg extension','Leg press',
  'Lunge','Overhead press','Plank','Pull-up','Push-up','Romanian deadlift','Rowing machine','Seated cable row',
  'Shoulder press machine','Side plank','Split squat','Stair climber','Step-up','Treadmill jogging','Treadmill walking',
  'Triceps pushdown','Walking','Wall sit',
];

export const classNames = [
  'Aerobics','Beginner strength','Bodyweight circuit','Boot camp','Cardio circuit','Dance fitness','Functional training',
  'Group cycling','HIIT','Mobility','Pilates','Resistance band training','Stretching','Yoga',
];

export const workoutFocuses = ['Balance','Cardio','Core stability','Endurance','Flexibility','Full body','Lower body',
  'Mobility','Power','Recovery','Strength','Upper body'];
export const workoutLevels = ['Beginner','Intermediate','Advanced','All levels'];

export const workoutCadences = {
  daily:{label:'Daily',days:1,description:'Repeat the same session each day.'},
  weekly:{label:'Weekly',days:7,description:'Build a 7-day mix of training and rest.'},
  two_week:{label:'Two-week',days:14,description:'Alternate two weeks of sessions.'},
  four_week:{label:'Four-week',days:28,description:'Build a 28-day training rotation.'},
} as const;
export type WorkoutCadence = keyof typeof workoutCadences;

export const expenseCategories = [
  'Bank fees','Cleaning','Equipment','Insurance','Maintenance','Marketing','Member amenities','Payroll',
  'Professional fees','Rent','Repairs','Software','Supplies','Taxes','Utilities',
];
